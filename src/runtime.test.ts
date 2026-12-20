import { expect, it } from "vitest";

// The suite exists to prove behaviour on Bun (the sandbox above all), so it
// must fail loudly if it ever runs on Node instead.
it("runs on the Bun runtime", () => {
	expect(process.versions.bun).toMatch(/^\d+\.\d+\.\d+/);
	expect(typeof Bun).toBe("object");
});
