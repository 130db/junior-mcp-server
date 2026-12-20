import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Operations = typeof import("./operations.js");

const originalCwd = process.cwd();
let base: string;
let root: string;
let outside: string;
let ops: Operations;

// The sandbox root is process.cwd() at import time, so each test enters a
// fresh temp dir and imports fresh copies of the modules.
beforeEach(async () => {
	base = realpathSync(mkdtempSync(join(tmpdir(), "junior-ops-")));
	root = join(base, "root");
	outside = join(base, "outside");
	mkdirSync(root);
	mkdirSync(outside);
	writeFileSync(join(outside, "secret.txt"), "secret");
	process.chdir(root);
	vi.resetModules();
	ops = await import("./operations.js");
});

afterEach(() => {
	process.chdir(originalCwd);
	rmSync(base, { recursive: true, force: true });
});

describe("fsRead", () => {
	it("reads a file", async () => {
		writeFileSync(join(root, "a.txt"), "hello");
		await expect(ops.fsRead("a.txt")).resolves.toBe("hello");
	});

	it("reports a missing file", async () => {
		await expect(ops.fsRead("missing.txt")).rejects.toThrow(
			"File not found: missing.txt",
		);
	});

	it("refuses a directory", async () => {
		mkdirSync(join(root, "dir"));
		await expect(ops.fsRead("dir")).rejects.toThrow(
			"Path is a directory, not a file: dir",
		);
	});

	it("refuses a file symlink that points outside", async () => {
		symlinkSync(join(outside, "secret.txt"), join(root, "link.txt"));
		await expect(ops.fsRead("link.txt")).rejects.toThrow(
			/resolves via symlink outside/,
		);
	});

	it("refuses a path outside the sandbox", async () => {
		await expect(ops.fsRead("../outside/secret.txt")).rejects.toThrow(
			/escapes the working directory/,
		);
	});
});

describe("fsWrite", () => {
	it("writes a file and returns its absolute path", async () => {
		await expect(ops.fsWrite("a.txt", "content")).resolves.toBe(
			join(root, "a.txt"),
		);
		expect(readFileSync(join(root, "a.txt"), "utf-8")).toBe("content");
	});

	it("creates missing parent directories", async () => {
		await ops.fsWrite("x/y/z.txt", "deep");
		expect(readFileSync(join(root, "x", "y", "z.txt"), "utf-8")).toBe("deep");
	});

	it("overwrites an existing file", async () => {
		writeFileSync(join(root, "a.txt"), "old");
		await ops.fsWrite("a.txt", "new");
		expect(readFileSync(join(root, "a.txt"), "utf-8")).toBe("new");
	});

	it("refuses a path outside the sandbox and writes nothing", async () => {
		await expect(ops.fsWrite("../outside/new.txt", "x")).rejects.toThrow(
			/escapes the working directory/,
		);
		expect(existsSync(join(outside, "new.txt"))).toBe(false);
	});

	it("refuses a new file through a directory symlink that points outside", async () => {
		symlinkSync(outside, join(root, "out"));
		await expect(ops.fsWrite("out/new.txt", "x")).rejects.toThrow(
			/outside the working directory/,
		);
		expect(existsSync(join(outside, "new.txt"))).toBe(false);
	});

	it("refuses a dangling symlink that points outside", async () => {
		symlinkSync(join(outside, "created.txt"), join(root, "dangling.txt"));
		await expect(ops.fsWrite("dangling.txt", "x")).rejects.toThrow(
			/outside the working directory/,
		);
		expect(existsSync(join(outside, "created.txt"))).toBe(false);
	});
});

describe("fsEdit", () => {
	beforeEach(() => {
		writeFileSync(join(root, "code.ts"), "const a = 1;\nconst b = 2;\n");
	});

	it("replaces text found exactly once and returns the new content", async () => {
		const updated = "const a = 10;\nconst b = 2;\n";
		await expect(ops.fsEdit("code.ts", "a = 1", "a = 10")).resolves.toBe(
			updated,
		);
		expect(readFileSync(join(root, "code.ts"), "utf-8")).toBe(updated);
	});

	it("reports text that is not found and leaves the file alone", async () => {
		await expect(ops.fsEdit("code.ts", "nope", "x")).rejects.toThrow(
			/old_text not found in file/,
		);
		expect(readFileSync(join(root, "code.ts"), "utf-8")).toBe(
			"const a = 1;\nconst b = 2;\n",
		);
	});

	it("reports text found more than once and leaves the file alone", async () => {
		await expect(ops.fsEdit("code.ts", "const", "let")).rejects.toThrow(
			"Found 2 occurrences of old_text",
		);
		expect(readFileSync(join(root, "code.ts"), "utf-8")).toBe(
			"const a = 1;\nconst b = 2;\n",
		);
	});

	it("inserts replacement text literally, dollar signs included", async () => {
		await ops.fsEdit("code.ts", "a = 1", "a = `$& $$ $' $1`");
		expect(readFileSync(join(root, "code.ts"), "utf-8")).toBe(
			"const a = `$& $$ $' $1`;\nconst b = 2;\n",
		);
	});

	it("reports a missing file", async () => {
		await expect(ops.fsEdit("missing.ts", "a", "b")).rejects.toThrow(
			"File not found: missing.ts",
		);
	});

	it("refuses a path outside the sandbox", async () => {
		await expect(
			ops.fsEdit("../outside/secret.txt", "secret", "x"),
		).rejects.toThrow(/escapes the working directory/);
		expect(readFileSync(join(outside, "secret.txt"), "utf-8")).toBe("secret");
	});
});

describe("fsDelete", () => {
	it("deletes a file", async () => {
		writeFileSync(join(root, "a.txt"), "a");
		await ops.fsDelete("a.txt");
		expect(existsSync(join(root, "a.txt"))).toBe(false);
	});

	it("reports a missing file", async () => {
		await expect(ops.fsDelete("missing.txt")).rejects.toThrow(
			"File not found: missing.txt",
		);
	});

	it("refuses a directory and keeps it", async () => {
		mkdirSync(join(root, "dir"));
		await expect(ops.fsDelete("dir")).rejects.toThrow(
			"Path is a directory, not a file: dir",
		);
		expect(existsSync(join(root, "dir"))).toBe(true);
	});

	it("refuses a path outside the sandbox and keeps the file", async () => {
		await expect(ops.fsDelete("../outside/secret.txt")).rejects.toThrow(
			/escapes the working directory/,
		);
		expect(existsSync(join(outside, "secret.txt"))).toBe(true);
	});

	it.todo(
		"deletes a symlink itself, not its target (today it deletes the target: validatePath returns the real path)",
	);
});
