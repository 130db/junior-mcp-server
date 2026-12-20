import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	checkRateLimit,
	recordRateLimit,
	resetRateLimit,
} from "./rate-limit.js";

const NOW = new Date("2026-12-20T12:00:00Z");

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	resetRateLimit();
});

afterEach(() => {
	vi.useRealTimers();
});

/** Seconds still blocked, read from the message, or null when not blocked. */
function remaining(): number | null {
	const msg = checkRateLimit();
	if (msg === null) return null;
	const match = msg.match(/Try again in ~(\d+)s/);
	if (!match) throw new Error(`unexpected message: ${msg}`);
	return Number(match[1]);
}

/** How long the cooldown lasts: advance until it lifts, in whole seconds. */
function cooldownSeconds(): number {
	let seconds = 0;
	while (checkRateLimit() !== null) {
		vi.advanceTimersByTime(1000);
		seconds += 1;
		if (seconds > 100_000) throw new Error("cooldown never lifted");
	}
	return seconds;
}

describe("checkRateLimit", () => {
	it("is clear before any 429", () => {
		expect(checkRateLimit()).toBeNull();
	});

	it("explains the block with the remaining time", () => {
		recordRateLimit("30");
		const msg = checkRateLimit();
		expect(msg).toContain("Junior is rate-limited by OpenAI");
		expect(msg).toContain("Try again in ~30s");
	});

	it("counts down and clears when the cooldown ends", () => {
		recordRateLimit("30");
		vi.advanceTimersByTime(10_000);
		expect(remaining()).toBe(20);
		vi.advanceTimersByTime(19_999);
		expect(remaining()).toBe(1);
		vi.advanceTimersByTime(1);
		expect(checkRateLimit()).toBeNull();
	});

	it("rounds a partial second up", () => {
		recordRateLimit("30");
		vi.advanceTimersByTime(500);
		expect(remaining()).toBe(30);
	});
});

describe("recordRateLimit", () => {
	it("reads Retry-After as seconds", () => {
		recordRateLimit("120");
		expect(cooldownSeconds()).toBe(120);
	});

	it("accepts fractional seconds", () => {
		recordRateLimit("1.5");
		vi.advanceTimersByTime(1499);
		expect(checkRateLimit()).not.toBeNull();
		vi.advanceTimersByTime(1);
		expect(checkRateLimit()).toBeNull();
	});

	it("reads Retry-After as an HTTP date", () => {
		recordRateLimit(new Date(NOW.getTime() + 45_000).toUTCString());
		expect(cooldownSeconds()).toBe(45);
	});

	it("rounds an HTTP date up to whole seconds", () => {
		// HTTP dates have whole seconds; 300 ms before NOW the gap is 45.3 s.
		vi.setSystemTime(NOW.getTime() - 300);
		recordRateLimit(new Date(NOW.getTime() + 45_000).toUTCString());
		expect(remaining()).toBe(46);
	});

	it("waits at least one second for an HTTP date in the past", () => {
		recordRateLimit(new Date(NOW.getTime() - 60_000).toUTCString());
		expect(cooldownSeconds()).toBe(1);
	});

	it.each([
		["missing", null],
		["empty", ""],
		["not a number or date", "soon"],
	])("defaults to 60 seconds when the header is %s", (_label, header) => {
		recordRateLimit(header);
		expect(cooldownSeconds()).toBe(60);
	});

	it("treats 0 as a date string and waits one second", () => {
		// Number("0") is not > 0, so "0" falls through to Date.parse, which
		// reads it as the year 2000: a past date, so the 1 s floor applies.
		recordRateLimit("0");
		expect(cooldownSeconds()).toBe(1);
	});

	it("replaces an earlier cooldown with the latest one", () => {
		recordRateLimit("120");
		recordRateLimit("10");
		expect(cooldownSeconds()).toBe(10);
	});
});

describe("resetRateLimit", () => {
	it("clears an active cooldown", () => {
		recordRateLimit("120");
		resetRateLimit();
		expect(checkRateLimit()).toBeNull();
	});
});
