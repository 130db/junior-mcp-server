import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	checkRateLimit,
	recordRateLimit,
	resetRateLimit,
} from "./rate-limit.js";

describe("rate-limit", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		resetRateLimit();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	describe("checkRateLimit", () => {
		it("returns null when not rate-limited", () => {
			expect(checkRateLimit()).toBeNull();
		});

		it("returns an error message while rate-limited", () => {
			recordRateLimit("60");
			const msg = checkRateLimit();
			expect(msg).not.toBeNull();
			expect(msg).toContain("rate-limited");
			expect(msg).toContain("60s");
		});

		it("returns null after the cooldown expires", () => {
			recordRateLimit("30");
			vi.advanceTimersByTime(31_000);
			expect(checkRateLimit()).toBeNull();
		});

		it("still blocks one second before cooldown expires", () => {
			recordRateLimit("30");
			vi.advanceTimersByTime(29_000);
			expect(checkRateLimit()).not.toBeNull();
		});
	});

	describe("recordRateLimit", () => {
		it("defaults to 60 s when header is null", () => {
			recordRateLimit(null);
			expect(checkRateLimit()).toContain("60s");
		});

		it("parses a numeric Retry-After header", () => {
			recordRateLimit("45");
			expect(checkRateLimit()).toContain("45s");
		});

		it("parses an HTTP-date Retry-After header", () => {
			const future = new Date(Date.now() + 90_000).toUTCString();
			recordRateLimit(future);
			expect(checkRateLimit()).not.toBeNull();
		});

		it("uses 1 s minimum for an already-expired HTTP-date", () => {
			const past = new Date(Date.now() - 1000).toUTCString();
			recordRateLimit(past);
			expect(checkRateLimit()).not.toBeNull();
			vi.advanceTimersByTime(2_000);
			expect(checkRateLimit()).toBeNull();
		});

		it("falls back to 60 s for an unrecognised header value", () => {
			recordRateLimit("not-a-date-or-number");
			expect(checkRateLimit()).toContain("60s");
		});
	});

	describe("resetRateLimit", () => {
		it("clears an active rate limit", () => {
			recordRateLimit("60");
			expect(checkRateLimit()).not.toBeNull();
			resetRateLimit();
			expect(checkRateLimit()).toBeNull();
		});
	});
});
