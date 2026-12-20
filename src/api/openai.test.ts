import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from "vitest";

// Bun reads HOME once at startup, Node on every homedir() call. The token path
// comes from homedir(), so it follows the stubbed HOME on both runtimes.
vi.mock("node:os", async (importOriginal) => {
	const os = await importOriginal<typeof import("node:os")>();
	const homedir = () => process.env.HOME ?? os.homedir();
	return { ...os, default: { ...os, homedir }, homedir };
});

type OpenAI = typeof import("./openai.js");
type RateLimit = typeof import("./rate-limit.js");
type Constants = typeof import("../auth/constants.js");

let home: string;
let fetchMock: Mock<typeof fetch>;
let openai: OpenAI;
let rateLimit: RateLimit;
let constants: Constants;

function jwt(payload: Record<string, unknown>): string {
	const part = (value: unknown) =>
		Buffer.from(JSON.stringify(value)).toString("base64url");
	return `${part({ alg: "none" })}.${part(payload)}.sig`;
}

function accessToken(accountId: string): string {
	return jwt({
		"https://api.openai.com/auth": { chatgpt_account_id: accountId },
	});
}

function json(body: unknown, init?: ResponseInit): Response {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { "Content-Type": "application/json" },
		...init,
	});
}

const completed = {
	id: "resp_1",
	output: [
		{
			type: "reasoning",
			summary: [
				{ type: "summary_text", text: "Thought " },
				{ type: "summary_text", text: "hard." },
			],
		},
		{
			type: "message",
			content: [
				{ type: "output_text", text: "Hello " },
				{ type: "refusal" },
				{ type: "output_text", text: "there." },
			],
		},
	],
	usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
};

function writeTokens(tokens: Record<string, unknown>): void {
	mkdirSync(join(home, ".junior"), { recursive: true });
	writeFileSync(join(home, ".junior", "auth.json"), JSON.stringify(tokens));
}

/** Imports fresh modules so HOME and JUNIOR_* are read again. */
async function load(): Promise<void> {
	vi.resetModules();
	constants = await import("../auth/constants.js");
	rateLimit = await import("./rate-limit.js");
	openai = await import("./openai.js");
	// Never let a test reach the real ~/.junior/auth.json.
	expect(constants.TOKEN_PATH.startsWith(home)).toBe(true);
}

function sentRequest(call = 0): {
	url: string;
	headers: Record<string, string>;
	body: Record<string, unknown>;
} {
	const [url, init] = fetchMock.mock.calls[call] ?? [];
	return {
		url: String(url),
		headers: (init?.headers ?? {}) as Record<string, string>,
		body: JSON.parse(String(init?.body)) as Record<string, unknown>,
	};
}

beforeEach(async () => {
	home = realpathSync(mkdtempSync(join(tmpdir(), "junior-home-")));
	vi.stubEnv("HOME", home);
	vi.stubEnv("OPENAI_API_KEY", "");
	vi.stubEnv("JUNIOR_MODEL", undefined);
	vi.stubEnv("JUNIOR_REASONING", undefined);
	vi.stubEnv("JUNIOR_TIMEOUT_MS", undefined);
	fetchMock = vi.fn<typeof fetch>();
	vi.stubGlobal("fetch", fetchMock);
	await load();
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.useRealTimers();
	rmSync(home, { recursive: true, force: true });
});

describe("config", () => {
	it("defaults the model and reasoning effort", () => {
		expect(openai.config).toEqual({
			model: "gpt-5.4",
			reasoningEffort: "high",
		});
	});

	it("reads JUNIOR_MODEL and JUNIOR_REASONING", async () => {
		vi.stubEnv("JUNIOR_MODEL", "gpt-test");
		vi.stubEnv("JUNIOR_REASONING", "low");
		await load();
		expect(openai.config).toEqual({
			model: "gpt-test",
			reasoningEffort: "low",
		});
	});
});

describe("callJunior with OPENAI_API_KEY", () => {
	beforeEach(() => {
		vi.stubEnv("OPENAI_API_KEY", "sk-test");
	});

	it("posts to the Responses API with the key", async () => {
		fetchMock.mockResolvedValue(json(completed));
		await openai.callJunior("Do it", "low");

		const sent = sentRequest();
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(sent.url).toBe(constants.OPENAI_API_URL);
		expect(sent.headers).toEqual({
			"Content-Type": "application/json",
			Authorization: "Bearer sk-test",
		});
		expect(sent.body).toEqual({
			model: "gpt-5.4",
			instructions: "You are a helpful assistant.",
			input: [{ role: "user", content: "Do it" }],
			reasoning: { effort: "low" },
		});
	});

	it("uses the system prompt as instructions", async () => {
		fetchMock.mockResolvedValue(json(completed));
		await openai.callJunior("Do it", "high", "Be terse.");
		expect(sentRequest().body.instructions).toBe("Be terse.");
	});

	it("collects output text, thinking summary and usage", async () => {
		fetchMock.mockResolvedValue(json(completed));
		await expect(openai.callJunior("Do it", "high")).resolves.toEqual({
			text: "Hello there.",
			thinkingSummary: "Thought hard.",
			usage: "tokens: 10 in → 5 out (15 total)",
		});
	});

	it("reports unknown usage when the API sends none", async () => {
		fetchMock.mockResolvedValue(json({ id: "r", output: [] }));
		await expect(openai.callJunior("Do it", "high")).resolves.toEqual({
			text: "",
			thinkingSummary: "",
			usage: "usage: unknown",
		});
	});

	it("records a 429 in the rate limiter and blocks the next call", async () => {
		vi.useFakeTimers();
		fetchMock.mockResolvedValue(
			new Response("slow down", {
				status: 429,
				headers: { "Retry-After": "30" },
			}),
		);

		await expect(openai.callJunior("Do it", "high")).rejects.toThrow(
			"Junior got rejected (429): slow down",
		);
		expect(rateLimit.checkRateLimit()).toContain("Try again in ~30s");

		await expect(openai.callJunior("Again", "high")).rejects.toThrow(
			/rate-limited by OpenAI/,
		);
		expect(fetchMock).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(30_000);
		fetchMock.mockResolvedValue(json(completed));
		await expect(openai.callJunior("Later", "high")).resolves.toMatchObject({
			text: "Hello there.",
		});
	});

	it("throws on another error status without a cooldown or a retry", async () => {
		fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
		await expect(openai.callJunior("Do it", "medium")).rejects.toThrow(
			"Junior got rejected (500): boom\nModel: gpt-5.4 | Reasoning: medium",
		);
		expect(rateLimit.checkRateLimit()).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe("callJunior retries", () => {
	const unavailable = (status: number) => () =>
		Promise.resolve(new Response("busy", { status }));

	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubEnv("OPENAI_API_KEY", "sk-test");
	});

	it.each([502, 503, 504])(
		"retries a %i and returns the next answer",
		async (status) => {
			fetchMock
				.mockImplementationOnce(unavailable(status))
				.mockResolvedValueOnce(json(completed));

			const result = openai.callJunior("Do it", "high");
			await vi.runAllTimersAsync();

			await expect(result).resolves.toMatchObject({ text: "Hello there." });
			expect(fetchMock).toHaveBeenCalledTimes(2);
		},
	);

	it("waits 1 s, then 2 s, then gives up after two retries", async () => {
		fetchMock.mockImplementation(unavailable(503));

		const result = openai.callJunior("Do it", "high");
		const rejected = expect(result).rejects.toThrow(
			"Junior got rejected (503): busy",
		);

		await vi.advanceTimersByTimeAsync(0);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(999);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(1999);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(fetchMock).toHaveBeenCalledTimes(3);

		await rejected;
		await vi.runAllTimersAsync();
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it("records a 429 that arrives on a retry and stops", async () => {
		fetchMock.mockImplementationOnce(unavailable(503)).mockResolvedValueOnce(
			new Response("slow down", {
				status: 429,
				headers: { "Retry-After": "30" },
			}),
		);

		const result = openai.callJunior("Do it", "high");
		const rejected = expect(result).rejects.toThrow(
			"Junior got rejected (429): slow down",
		);
		await vi.runAllTimersAsync();
		await rejected;

		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(rateLimit.checkRateLimit()).toContain("Try again in ~30s");
	});
});

describe("request timeout", () => {
	const timeoutError = () =>
		new DOMException("The operation timed out.", "TimeoutError");

	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubEnv("OPENAI_API_KEY", "sk-test");
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("gives each request 10 minutes by default", async () => {
		const timeout = vi.spyOn(AbortSignal, "timeout");
		fetchMock.mockResolvedValue(json(completed));
		await openai.callJunior("Do it", "high");
		expect(timeout).toHaveBeenCalledWith(600_000);
		expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
	});

	it("reads JUNIOR_TIMEOUT_MS", async () => {
		vi.stubEnv("JUNIOR_TIMEOUT_MS", "1234");
		await load();
		const timeout = vi.spyOn(AbortSignal, "timeout");
		fetchMock.mockResolvedValue(json(completed));
		await openai.callJunior("Do it", "high");
		expect(timeout).toHaveBeenCalledWith(1234);
	});

	it.each(["", "   "])(
		"treats an empty JUNIOR_TIMEOUT_MS (%j) as unset",
		async (value) => {
			vi.stubEnv("JUNIOR_TIMEOUT_MS", value);
			await load();
			const timeout = vi.spyOn(AbortSignal, "timeout");
			fetchMock.mockResolvedValue(json(completed));
			await openai.callJunior("Do it", "high");
			expect(timeout).toHaveBeenCalledWith(600_000);
		},
	);

	it.each(["abc", "0", "-5", "1.5", "Infinity", "10s"])(
		"refuses to start with JUNIOR_TIMEOUT_MS=%s",
		async (value) => {
			vi.stubEnv("JUNIOR_TIMEOUT_MS", value);
			await expect(load()).rejects.toThrow(
				`JUNIOR_TIMEOUT_MS must be a whole number of milliseconds above 0, got "${value}"`,
			);
		},
	);

	it("does not retry a request that timed out and names the setting", async () => {
		fetchMock.mockRejectedValue(timeoutError());

		const result = openai.callJunior("Do it", "high");
		const rejected = expect(result).rejects.toThrow(
			"Junior timed out after 600 s. Set JUNIOR_TIMEOUT_MS (now 600000 ms) to wait longer.",
		);
		await vi.runAllTimersAsync();
		await rejected;
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("reports a timeout while the answer is still streaming in", async () => {
		const response = json(completed);
		vi.spyOn(response, "json").mockRejectedValue(timeoutError());
		fetchMock.mockResolvedValue(response);

		const result = openai.callJunior("Do it", "high");
		const rejected = expect(result).rejects.toThrow(
			/Junior timed out after 600 s\. Set JUNIOR_TIMEOUT_MS/,
		);
		await vi.runAllTimersAsync();
		await rejected;
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("reports a network error without retrying", async () => {
		fetchMock.mockRejectedValue(
			new TypeError(
				"Unable to connect. Is the computer able to access the url?",
			),
		);

		const result = openai.callJunior("Do it", "high");
		const rejected = expect(result).rejects.toThrow(
			"Unable to connect. Is the computer able to access the url?",
		);
		await vi.runAllTimersAsync();
		await rejected;
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe("callJunior with OAuth tokens", () => {
	const farFuture = Math.floor(Date.now() / 1000) + 3600;

	function sse(...events: unknown[]): Response {
		const body = events
			.map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`)
			.join("");
		return new Response(body, { status: 200 });
	}

	it("fails with instructions when there are no credentials", async () => {
		await expect(openai.callJunior("Do it", "high")).rejects.toThrow(
			/No credentials found/,
		);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("prefers OPENAI_API_KEY over stored tokens", async () => {
		writeTokens({
			access_token: accessToken("acct_1"),
			refresh_token: "r1",
			expires_at: farFuture,
			chatgpt_account_id: "acct_1",
		});
		vi.stubEnv("OPENAI_API_KEY", "sk-test");
		fetchMock.mockResolvedValue(json(completed));
		await openai.callJunior("Do it", "high");
		expect(sentRequest().url).toBe(constants.OPENAI_API_URL);
	});

	it("calls the ChatGPT backend with the stored token and parses the stream", async () => {
		const token = accessToken("acct_1");
		writeTokens({
			access_token: token,
			refresh_token: "r1",
			expires_at: farFuture,
			chatgpt_account_id: "acct_1",
		});
		fetchMock.mockResolvedValue(
			sse(
				{ type: "response.created" },
				{ type: "response.completed", response: completed },
			),
		);

		await expect(openai.callJunior("Do it", "high")).resolves.toMatchObject({
			text: "Hello there.",
		});

		const sent = sentRequest();
		expect(sent.url).toBe(constants.CHATGPT_API_URL);
		expect(sent.headers).toEqual({
			"Content-Type": "application/json",
			Authorization: `Bearer ${token}`,
			"Chatgpt-Account-Id": "acct_1",
		});
		expect(sent.body).toMatchObject({ store: false, stream: true });
	});

	it("skips malformed stream lines", async () => {
		writeTokens({
			access_token: accessToken("acct_1"),
			refresh_token: "r1",
			expires_at: farFuture,
			chatgpt_account_id: "acct_1",
		});
		fetchMock.mockResolvedValue(
			new Response(
				`data: ${JSON.stringify({ type: "response.completed", response: completed })}\n\ndata: {not json\n\n`,
			),
		);
		await expect(openai.callJunior("Do it", "high")).resolves.toMatchObject({
			text: "Hello there.",
		});
	});

	it("fails when the stream has no completed event", async () => {
		writeTokens({
			access_token: accessToken("acct_1"),
			refresh_token: "r1",
			expires_at: farFuture,
			chatgpt_account_id: "acct_1",
		});
		fetchMock.mockResolvedValue(sse({ type: "response.created" }));
		await expect(openai.callJunior("Do it", "high")).rejects.toThrow(
			"No response.completed event found in stream",
		);
	});

	it("refreshes a token that expires within a minute and saves it", async () => {
		writeTokens({
			access_token: accessToken("acct_old"),
			refresh_token: "r_old",
			expires_at: Math.floor(Date.now() / 1000) + 30,
			chatgpt_account_id: "acct_old",
		});
		const fresh = accessToken("acct_new");
		fetchMock
			.mockResolvedValueOnce(
				json({ access_token: fresh, refresh_token: "r_new", expires_in: 3600 }),
			)
			.mockResolvedValueOnce(
				sse({ type: "response.completed", response: completed }),
			);

		await openai.callJunior("Do it", "high");

		const refresh = sentRequest(0);
		expect(refresh.url).toBe(constants.OAUTH_TOKEN_URL);
		expect(refresh.body).toMatchObject({
			grant_type: "refresh_token",
			refresh_token: "r_old",
		});
		expect(sentRequest(1).headers).toMatchObject({
			Authorization: `Bearer ${fresh}`,
			"Chatgpt-Account-Id": "acct_new",
		});

		const saved = JSON.parse(
			readFileSync(join(home, ".junior", "auth.json"), "utf-8"),
		);
		expect(saved).toMatchObject({
			access_token: fresh,
			refresh_token: "r_new",
			chatgpt_account_id: "acct_new",
		});
		expect(saved.expires_at).toBeGreaterThan(Date.now() / 1000 + 3500);
	});

	it("shares one refresh between concurrent calls", async () => {
		writeTokens({
			access_token: accessToken("acct_old"),
			refresh_token: "r_old",
			expires_at: 0,
			chatgpt_account_id: "acct_old",
		});
		const fresh = accessToken("acct_new");
		fetchMock.mockImplementation(async (input) =>
			String(input) === constants.OAUTH_TOKEN_URL
				? json({
						access_token: fresh,
						refresh_token: "r_new",
						expires_in: 3600,
					})
				: sse({ type: "response.completed", response: completed }),
		);

		await Promise.all([
			openai.callJunior("One", "high"),
			openai.callJunior("Two", "high"),
		]);

		const urls = fetchMock.mock.calls.map(([url]) => String(url));
		expect(urls.filter((url) => url === constants.OAUTH_TOKEN_URL)).toEqual([
			constants.OAUTH_TOKEN_URL,
		]);
		expect(
			urls.filter((url) => url === constants.CHATGPT_API_URL),
		).toHaveLength(2);
		for (const call of [1, 2]) {
			expect(sentRequest(call).headers).toMatchObject({
				Authorization: `Bearer ${fresh}`,
			});
		}
	});

	it("tries the refresh again after a failed one", async () => {
		writeTokens({
			access_token: accessToken("acct_old"),
			refresh_token: "r_old",
			expires_at: 0,
			chatgpt_account_id: "acct_old",
		});
		fetchMock
			.mockResolvedValueOnce(new Response("nope", { status: 500 }))
			.mockResolvedValueOnce(
				json({
					access_token: accessToken("acct_new"),
					refresh_token: "r_new",
					expires_in: 3600,
				}),
			)
			.mockResolvedValueOnce(
				sse({ type: "response.completed", response: completed }),
			);

		await expect(openai.callJunior("Do it", "high")).rejects.toThrow(
			"Token refresh failed (500): nope",
		);
		await expect(openai.callJunior("Do it", "high")).resolves.toMatchObject({
			text: "Hello there.",
		});
		expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
			constants.OAUTH_TOKEN_URL,
		);
	});

	it("does not save anything when the refresh fails", async () => {
		writeTokens({
			access_token: accessToken("acct_old"),
			refresh_token: "r_old",
			expires_at: 0,
			chatgpt_account_id: "acct_old",
		});
		fetchMock.mockResolvedValueOnce(new Response("nope", { status: 401 }));
		await expect(openai.callJunior("Do it", "high")).rejects.toThrow(
			"Token refresh failed (401): nope",
		);
		expect(
			JSON.parse(readFileSync(join(home, ".junior", "auth.json"), "utf-8"))
				.refresh_token,
		).toBe("r_old");
		expect(existsSync(join(home, ".junior", "auth.json"))).toBe(true);
	});
});

describe("formatResponse", () => {
	it("puts the thinking summary first when there is one", () => {
		expect(
			openai.formatResponse("Answer", "Thinking", "usage: unknown", "high"),
		).toBe(
			"🧠 Junior's thinking (high):\nThinking\n\n---\n\n💬 Junior says:\nAnswer\n\n---\n\n📊 usage: unknown",
		);
	});

	it("leaves the thinking section out when it is empty", () => {
		expect(openai.formatResponse("Answer", "", "tokens: 1", "low")).toBe(
			"💬 Junior says:\nAnswer\n\n---\n\n📊 tokens: 1",
		);
	});
});
