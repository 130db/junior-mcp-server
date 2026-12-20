import { createHash } from "node:crypto";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from "vitest";
import {
	OAUTH_AUTHORIZE_URL,
	OAUTH_CLIENT_ID,
	OAUTH_REDIRECT_URI,
	OAUTH_SCOPES,
	OAUTH_TOKEN_URL,
} from "./constants.js";
import {
	buildAuthorizationUrl,
	exchangeCodeForTokens,
	generatePkce,
	generateState,
	refreshAccessToken,
} from "./oauth.js";

const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;

describe("generatePkce", () => {
	it("makes a 43-character base64url verifier (32 random bytes)", () => {
		const { verifier } = generatePkce();
		expect(verifier).toMatch(BASE64URL_43);
		expect(Buffer.from(verifier, "base64url")).toHaveLength(32);
	});

	it("derives the S256 challenge from the verifier", () => {
		const { verifier, challenge } = generatePkce();
		expect(challenge).toMatch(BASE64URL_43);
		expect(challenge).toBe(
			createHash("sha256").update(verifier).digest("base64url"),
		);
	});

	it("makes a new verifier each time", () => {
		expect(generatePkce().verifier).not.toBe(generatePkce().verifier);
	});
});

describe("generateState", () => {
	it("is a random UUID", () => {
		const state = generateState();
		expect(state).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
		expect(generateState()).not.toBe(state);
	});
});

describe("buildAuthorizationUrl", () => {
	it("points at the authorize endpoint with every PKCE parameter", () => {
		const url = new URL(buildAuthorizationUrl("state-1", "challenge-1"));
		expect(`${url.origin}${url.pathname}`).toBe(OAUTH_AUTHORIZE_URL);
		expect(Object.fromEntries(url.searchParams)).toEqual({
			response_type: "code",
			client_id: OAUTH_CLIENT_ID,
			redirect_uri: OAUTH_REDIRECT_URI,
			scope: OAUTH_SCOPES,
			state: "state-1",
			code_challenge: "challenge-1",
			code_challenge_method: "S256",
			audience: "https://api.openai.com/v1",
		});
	});

	it("encodes values that need escaping", () => {
		const url = new URL(buildAuthorizationUrl("a&b=c", "x y"));
		expect(url.searchParams.get("state")).toBe("a&b=c");
		expect(url.searchParams.get("code_challenge")).toBe("x y");
	});
});

describe("token endpoint calls", () => {
	let fetchMock: Mock<typeof fetch>;
	const tokens = { access_token: "a", refresh_token: "r", expires_in: 3600 };

	beforeEach(() => {
		fetchMock = vi.fn<typeof fetch>();
		vi.stubGlobal("fetch", fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function sent(): { url: string; init: RequestInit | undefined } {
		const [url, init] = fetchMock.mock.calls[0] ?? [];
		return { url: String(url), init };
	}

	it("exchanges the code and verifier for tokens", async () => {
		fetchMock.mockResolvedValue(Response.json(tokens));
		await expect(
			exchangeCodeForTokens("code-1", "verifier-1"),
		).resolves.toEqual(tokens);
		const { url, init } = sent();
		expect(url).toBe(OAUTH_TOKEN_URL);
		expect(init?.method).toBe("POST");
		expect(init?.headers).toEqual({ "Content-Type": "application/json" });
		expect(JSON.parse(String(init?.body))).toEqual({
			grant_type: "authorization_code",
			client_id: OAUTH_CLIENT_ID,
			code: "code-1",
			redirect_uri: OAUTH_REDIRECT_URI,
			code_verifier: "verifier-1",
		});
	});

	it("reports a failed exchange with its status and body", async () => {
		fetchMock.mockResolvedValue(new Response("bad code", { status: 400 }));
		await expect(exchangeCodeForTokens("c", "v")).rejects.toThrow(
			"Token exchange failed (400): bad code",
		);
	});

	it("refreshes with the refresh token", async () => {
		fetchMock.mockResolvedValue(Response.json(tokens));
		await expect(refreshAccessToken("r-1")).resolves.toEqual(tokens);
		const { url, init } = sent();
		expect(url).toBe(OAUTH_TOKEN_URL);
		expect(JSON.parse(String(init?.body))).toEqual({
			grant_type: "refresh_token",
			client_id: OAUTH_CLIENT_ID,
			refresh_token: "r-1",
		});
	});

	it("reports a failed refresh with its status and body", async () => {
		fetchMock.mockResolvedValue(new Response("expired", { status: 401 }));
		await expect(refreshAccessToken("r")).rejects.toThrow(
			"Token refresh failed (401): expired",
		);
	});
});
