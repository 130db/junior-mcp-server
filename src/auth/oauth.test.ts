import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OAUTH_CLIENT_ID, OAUTH_REDIRECT_URI } from "./constants.js";
import {
	buildAuthorizationUrl,
	exchangeCodeForTokens,
	generatePkce,
	generateState,
	refreshAccessToken,
} from "./oauth.js";

describe("generatePkce", () => {
	it("returns verifier and challenge strings", () => {
		const { verifier, challenge } = generatePkce();
		expect(typeof verifier).toBe("string");
		expect(typeof challenge).toBe("string");
		expect(verifier.length).toBeGreaterThan(0);
		expect(challenge.length).toBeGreaterThan(0);
	});

	it("challenge is SHA-256(verifier) in base64url", () => {
		const { verifier, challenge } = generatePkce();
		const expected = createHash("sha256").update(verifier).digest("base64url");
		expect(challenge).toBe(expected);
	});

	it("generates unique values on each call", () => {
		const a = generatePkce();
		const b = generatePkce();
		expect(a.verifier).not.toBe(b.verifier);
		expect(a.challenge).not.toBe(b.challenge);
	});
});

describe("generateState", () => {
	it("returns a UUID v4 string", () => {
		expect(generateState()).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
		);
	});

	it("generates unique values", () => {
		expect(generateState()).not.toBe(generateState());
	});
});

describe("buildAuthorizationUrl", () => {
	it("includes required OAuth parameters", () => {
		const url = new URL(buildAuthorizationUrl("mystate", "mychallenge"));
		expect(url.searchParams.get("response_type")).toBe("code");
		expect(url.searchParams.get("client_id")).toBe(OAUTH_CLIENT_ID);
		expect(url.searchParams.get("redirect_uri")).toBe(OAUTH_REDIRECT_URI);
		expect(url.searchParams.get("state")).toBe("mystate");
		expect(url.searchParams.get("code_challenge")).toBe("mychallenge");
		expect(url.searchParams.get("code_challenge_method")).toBe("S256");
	});
});

describe("exchangeCodeForTokens", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("returns the token response on success", async () => {
		const tokenResponse = {
			access_token: "access_abc",
			refresh_token: "refresh_xyz",
			expires_in: 3600,
		};
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response(JSON.stringify(tokenResponse), { status: 200 }),
			),
		);

		await expect(
			exchangeCodeForTokens("mycode", "myverifier"),
		).resolves.toEqual(tokenResponse);
	});

	it("throws with status on a non-OK response", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(new Response("Unauthorized", { status: 401 })),
		);

		await expect(
			exchangeCodeForTokens("code", "verifier"),
		).rejects.toThrow("Token exchange failed (401)");
	});
});

describe("refreshAccessToken", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("returns new tokens on success", async () => {
		const tokenResponse = {
			access_token: "new_access",
			refresh_token: "new_refresh",
			expires_in: 3600,
		};
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response(JSON.stringify(tokenResponse), { status: 200 }),
			),
		);

		await expect(refreshAccessToken("old_refresh")).resolves.toEqual(
			tokenResponse,
		);
	});

	it("throws with status on a non-OK response", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(new Response("Bad request", { status: 400 })),
		);

		await expect(refreshAccessToken("bad_token")).rejects.toThrow(
			"Token refresh failed (400)",
		);
	});
});
