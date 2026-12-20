import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const entry = join(import.meta.dirname, "index.ts");
let home: string;

beforeEach(() => {
	home = realpathSync(mkdtempSync(join(tmpdir(), "junior-cli-")));
});

afterEach(() => {
	rmSync(home, { recursive: true, force: true });
});

/** Runs the CLI in a temp HOME with only the given env, no .env files and no stdin. */
function run(args: string[], env: Record<string, string>) {
	const result = Bun.spawnSync({
		cmd: [process.execPath, "--no-env-file", entry, ...args],
		cwd: home,
		env: { PATH: process.env.PATH ?? "", HOME: home, ...env },
		stdin: "ignore",
	});
	return {
		exitCode: result.exitCode,
		stdout: result.stdout.toString(),
		stderr: result.stderr.toString(),
	};
}

it("reports a bad JUNIOR_TIMEOUT_MS as one plain line and exits 1", () => {
	const { exitCode, stderr } = run([], { JUNIOR_TIMEOUT_MS: "abc" });
	expect(exitCode).toBe(1);
	expect(stderr.trim()).toBe(
		'Junior failed: JUNIOR_TIMEOUT_MS must be a whole number of milliseconds above 0, got "abc"',
	);
});

it("keeps the auth commands working with a bad JUNIOR_TIMEOUT_MS", () => {
	const { exitCode, stdout } = run(["auth", "status"], {
		JUNIOR_TIMEOUT_MS: "abc",
	});
	expect(exitCode).toBe(0);
	expect(stdout).toContain("Not authenticated.");
});
