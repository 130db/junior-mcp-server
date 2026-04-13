import { describe, expect, it } from "vitest";
import { decodeJwtPayload, extractAccountId } from "./jwt.js";

function makeJwt(payload: Record<string, unknown>): string {
	const header = Buffer.from(
		JSON.stringify({ alg: "RS256", typ: "JWT" }),
	).toString("base64url");
	const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
	return `${header}.${body}.fakesignature`;
}

describe("decodeJwtPayload", () => {
	it("decodes a valid JWT payload", () => {
		const payload = { sub: "user123", exp: 9_999_999_999 };
		expect(decodeJwtPayload(makeJwt(payload))).toEqual(payload);
	});

	it("throws on wrong segment count", () => {
		expect(() => decodeJwtPayload("only.two")).toThrow("Invalid JWT");
		expect(() => decodeJwtPayload("one")).toThrow("Invalid JWT");
		expect(() => decodeJwtPayload("a.b.c.d")).toThrow("Invalid JWT");
	});

	it("throws on malformed JSON in payload", () => {
		const badPayload = Buffer.from("not-json").toString("base64url");
		expect(() => decodeJwtPayload(`hdr.${badPayload}.sig`)).toThrow();
	});
});

describe("extractAccountId", () => {
	it("returns the account ID from the nested claim", () => {
		const token = makeJwt({
			sub: "user123",
			"https://api.openai.com/auth": { chatgpt_account_id: "acc_abc123" },
		});
		expect(extractAccountId(token)).toBe("acc_abc123");
	});

	it("throws when the auth claim is absent", () => {
		expect(() => extractAccountId(makeJwt({ sub: "user123" }))).toThrow(
			"chatgpt_account_id",
		);
	});

	it("throws when chatgpt_account_id is not a string", () => {
		const token = makeJwt({
			"https://api.openai.com/auth": { chatgpt_account_id: 12345 },
		});
		expect(() => extractAccountId(token)).toThrow("chatgpt_account_id");
	});

	it("throws when chatgpt_account_id is an empty string", () => {
		const token = makeJwt({
			"https://api.openai.com/auth": { chatgpt_account_id: "" },
		});
		expect(() => extractAccountId(token)).toThrow("chatgpt_account_id");
	});

	it("throws when the auth claim is not an object", () => {
		const token = makeJwt({
			"https://api.openai.com/auth": "notanobject",
		});
		expect(() => extractAccountId(token)).toThrow("chatgpt_account_id");
	});
});
