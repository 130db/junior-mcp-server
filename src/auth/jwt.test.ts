import { describe, expect, it } from "vitest";
import { decodeJwtPayload, extractAccountId } from "./jwt.js";

function b64url(value: string): string {
	return Buffer.from(value).toString("base64url");
}

function jwt(payload: unknown): string {
	return `${b64url('{"alg":"none"}')}.${b64url(JSON.stringify(payload))}.sig`;
}

describe("decodeJwtPayload", () => {
	it("decodes the payload segment", () => {
		expect(decodeJwtPayload(jwt({ sub: "u1", n: 1 }))).toEqual({
			sub: "u1",
			n: 1,
		});
	});

	it("does not check the signature", () => {
		expect(decodeJwtPayload(`x.${b64url('{"a":1}')}.`)).toEqual({ a: 1 });
	});

	it("decodes base64url characters and missing padding", () => {
		// "??>" encodes to "Pz8-" and "~~~" to "fn5-" in base64url, where
		// standard base64 would use "+" and "/"; one byte leaves no padding.
		const payload = { q: "??>", t: "~~~", x: "é" };
		const segment = b64url(JSON.stringify(payload));
		expect(segment).not.toMatch(/[+/=]/);
		expect(decodeJwtPayload(`h.${segment}.s`)).toEqual(payload);
	});

	it("accepts a padded payload segment", () => {
		const segment = Buffer.from('{"a":1}').toString("base64");
		expect(segment.endsWith("=")).toBe(true);
		expect(decodeJwtPayload(`h.${segment}.s`)).toEqual({ a: 1 });
	});

	it.each(["", "onlyone", "two.parts", "a.b.c.d"])(
		"rejects %j for its segment count",
		(token) => {
			expect(() => decodeJwtPayload(token)).toThrow(
				"Invalid JWT: expected 3 segments",
			);
		},
	);

	it("rejects a payload that is not JSON", () => {
		expect(() => decodeJwtPayload(`h.${b64url("not json")}.s`)).toThrow(
			SyntaxError,
		);
	});

	it("rejects an empty payload segment", () => {
		expect(() => decodeJwtPayload("h..s")).toThrow(SyntaxError);
	});
});

describe("extractAccountId", () => {
	const claim = "https://api.openai.com/auth";

	it("returns chatgpt_account_id from the OpenAI auth claim", () => {
		expect(
			extractAccountId(jwt({ [claim]: { chatgpt_account_id: "acct_1" } })),
		).toBe("acct_1");
	});

	it.each([
		["no auth claim", {}],
		["a null claim", { [claim]: null }],
		["a string claim", { [claim]: "acct_1" }],
		["no account id", { [claim]: {} }],
		["an empty account id", { [claim]: { chatgpt_account_id: "" } }],
		["a numeric account id", { [claim]: { chatgpt_account_id: 7 } }],
	])("explains the failure for %s", (_label, payload) => {
		expect(() => extractAccountId(jwt(payload))).toThrow(
			/Could not extract chatgpt_account_id/,
		);
	});

	it("passes on a malformed token error", () => {
		expect(() => extractAccountId("bad")).toThrow(
			"Invalid JWT: expected 3 segments",
		);
	});
});
