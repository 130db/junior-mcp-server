import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// These must be declared before any imports that use them
vi.mock("../auth/token-store.js", () => ({
	loadTokens: vi.fn(),
	saveTokens: vi.fn(),
}));

vi.mock("../auth/oauth.js", () => ({
	refreshAccessToken: vi.fn(),
	generatePkce: vi.fn(),
	generateState: vi.fn(),
	buildAuthorizationUrl: vi.fn(),
	exchangeCodeForTokens: vi.fn(),
}));

import { loadTokens, saveTokens } from "../auth/token-store.js";
import { callJunior, formatResponse } from "./openai.js";
import { recordRateLimit, resetRateLimit } from "./rate-limit.js";

// A JWT payload that satisfies extractAccountId
function makeJwt(accountId: string): string {
	const header = Buffer.from(JSON.stringify({ alg: "RS256" })).toString(
		"base64url",
	);
	const payload = Buffer.from(
		JSON.stringify({
			"https://api.openai.com/auth": { chatgpt_account_id: accountId },
		}),
	).toString("base64url");
	return `${header}.${payload}.sig`;
}

const MOCK_TOKENS = {
	access_token: makeJwt("acc_test123"),
	refresh_token: "refresh_xyz",
	expires_at: Math.floor(Date.now() / 1000) + 9_999,
	chatgpt_account_id: "acc_test123",
};

// Minimal valid OpenAI Responses-API payload
const MOCK_OPENAI_RESPONSE = {
	id: "resp_test",
	output: [
		{
			type: "message",
			content: [{ type: "output_text", text: "Test answer" }],
		},
		{
			type: "reasoning",
			summary: [{ type: "summary_text", text: "Thought about it" }],
		},
	],
	usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
};

// SSE payload that parseStreamResponse will accept
function makeSse(response: unknown): string {
	return [
		`data: {"type":"other_event"}`,
		`data: {"type":"response.completed","response":${JSON.stringify(response)}}`,
	].join("\n");
}

// ─── formatResponse ───────────────────────────────────────────────────────────

describe("formatResponse", () => {
	it("includes thinking summary, response text, and usage", () => {
		const out = formatResponse(
			"Hello",
			"I reasoned",
			"tokens: 10 in → 5 out (15 total)",
			"high",
		);
		expect(out).toContain("Hello");
		expect(out).toContain("I reasoned");
		expect(out).toContain("tokens: 10 in");
		expect(out).toContain("high");
	});

	it("omits the thinking block when summary is empty", () => {
		const out = formatResponse(
			"Hello",
			"",
			"tokens: 10 in → 5 out (15 total)",
			"low",
		);
		expect(out).not.toContain("thinking");
		expect(out).toContain("Hello");
	});
});

// ─── callJunior ──────────────────────────────────────────────────────────────

describe("callJunior", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		resetRateLimit();
		// Default to OAuth path (no API key)
		vi.stubEnv("OPENAI_API_KEY", "");
		vi.mocked(loadTokens).mockResolvedValue(MOCK_TOKENS);
		vi.mocked(saveTokens).mockResolvedValue(undefined);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it("returns text, thinking summary, and usage via streaming (OAuth)", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response(makeSse(MOCK_OPENAI_RESPONSE), { status: 200 }),
			),
		);

		const result = await callJunior("Hello Junior", "high");
		expect(result.text).toBe("Test answer");
		expect(result.thinkingSummary).toBe("Thought about it");
		expect(result.usage).toContain("15 total");
	});

	it("returns text via JSON response (OPENAI_API_KEY)", async () => {
		vi.stubEnv("OPENAI_API_KEY", "sk-test-key");
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response(JSON.stringify(MOCK_OPENAI_RESPONSE), { status: 200 }),
			),
		);

		const result = await callJunior("Hello", "low");
		expect(result.text).toBe("Test answer");
	});

	it("reports unknown usage when usage field is absent", async () => {
		const noUsage = { ...MOCK_OPENAI_RESPONSE, usage: undefined };
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response(makeSse(noUsage), { status: 200 }),
			),
		);

		const result = await callJunior("Hello", "high");
		expect(result.usage).toBe("usage: unknown");
	});

	it("throws immediately on 429 and blocks the next call", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response("Too Many Requests", {
					status: 429,
					headers: { "retry-after": "30" },
				}),
			),
		);

		await expect(callJunior("Hello", "high")).rejects.toThrow("429");

		// The rate limiter should now block without calling fetch again
		vi.unstubAllGlobals();
		await expect(callJunior("Hello", "high")).rejects.toThrow("rate-limited");
	});

	it("throws immediately when already rate-limited", async () => {
		recordRateLimit("60");
		const fetchSpy = vi.fn();
		vi.stubGlobal("fetch", fetchSpy);

		await expect(callJunior("Hello", "high")).rejects.toThrow("rate-limited");
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("retries on 503 and succeeds on the second attempt", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn()
				.mockResolvedValueOnce(
					new Response("Service Unavailable", { status: 503 }),
				)
				.mockResolvedValueOnce(
					new Response(makeSse(MOCK_OPENAI_RESPONSE), { status: 200 }),
				),
		);

		const promise = callJunior("Hello", "high");
		await vi.runAllTimersAsync();
		const result = await promise;

		expect(result.text).toBe("Test answer");
		expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
	});

	it("throws after exhausting all retries on 503", async () => {
		vi.stubGlobal(
			"fetch",
			// mockResolvedValue reuses one Response instance; body can only be read
			// once per instance, so use mockImplementation to create a fresh one each call
			vi.fn().mockImplementation(() =>
				Promise.resolve(new Response("Service Unavailable", { status: 503 })),
			),
		);

		const p = callJunior("Hello", "high");
		// Attach rejection handler BEFORE running timers — otherwise the rejection
		// fires mid-runAllTimersAsync with no handler attached, triggering a warning
		const assertion = expect(p).rejects.toThrow("503");
		await vi.runAllTimersAsync();
		await assertion;

		expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3); // initial + 2 retries
	});

	it("throws when no credentials are available", async () => {
		vi.mocked(loadTokens).mockResolvedValue(null);
		await expect(callJunior("Hello", "high")).rejects.toThrow(
			"No credentials",
		);
	});

	it("throws when stream contains no response.completed event", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response("data: {\"type\":\"other\"}\n", { status: 200 }),
			),
		);

		await expect(callJunior("Hello", "high")).rejects.toThrow(
			"No response.completed event",
		);
	});
});
