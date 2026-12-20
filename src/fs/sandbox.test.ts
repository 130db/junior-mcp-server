import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Sandbox = typeof import("./sandbox.js");

const originalCwd = process.cwd();
let base: string;
let root: string;
let outside: string;
let sandbox: Sandbox;

// The sandbox root is process.cwd() at import time, so each test enters a
// fresh temp dir and imports a fresh copy of the module.
beforeEach(async () => {
	base = realpathSync(mkdtempSync(join(tmpdir(), "junior-sandbox-")));
	root = join(base, "root");
	outside = join(base, "outside");
	mkdirSync(root);
	mkdirSync(outside);
	writeFileSync(join(outside, "secret.txt"), "secret");
	process.chdir(root);
	vi.resetModules();
	sandbox = await import("./sandbox.js");
});

afterEach(() => {
	process.chdir(originalCwd);
	rmSync(base, { recursive: true, force: true });
});

describe("getSandboxRoot", () => {
	it("is the working directory at import time", () => {
		expect(sandbox.getSandboxRoot()).toBe(root);
	});
});

describe("validatePath inside the sandbox", () => {
	it("allows an existing file and returns its real path", async () => {
		writeFileSync(join(root, "a.txt"), "a");
		await expect(sandbox.validatePath("a.txt")).resolves.toBe(
			join(root, "a.txt"),
		);
	});

	it("allows a nested path", async () => {
		mkdirSync(join(root, "dir"));
		writeFileSync(join(root, "dir", "b.txt"), "b");
		await expect(sandbox.validatePath("dir/b.txt")).resolves.toBe(
			join(root, "dir", "b.txt"),
		);
	});

	it("allows an absolute path inside the root", async () => {
		writeFileSync(join(root, "a.txt"), "a");
		await expect(sandbox.validatePath(join(root, "a.txt"))).resolves.toBe(
			join(root, "a.txt"),
		);
	});

	it("allows .. that stays inside the root", async () => {
		mkdirSync(join(root, "dir"));
		writeFileSync(join(root, "a.txt"), "a");
		await expect(sandbox.validatePath("dir/../a.txt")).resolves.toBe(
			join(root, "a.txt"),
		);
	});

	it("allows a file whose name starts with two dots", async () => {
		writeFileSync(join(root, "..notes"), "n");
		await expect(sandbox.validatePath("..notes")).resolves.toBe(
			join(root, "..notes"),
		);
	});

	it("allows a symlink inside the root that points inside", async () => {
		writeFileSync(join(root, "target.txt"), "t");
		symlinkSync(join(root, "target.txt"), join(root, "link.txt"));
		await expect(sandbox.validatePath("link.txt")).resolves.toBe(
			join(root, "target.txt"),
		);
	});

	it("allows a dangling symlink whose target is inside", async () => {
		symlinkSync(join(root, "later.txt"), join(root, "pending.txt"));
		await expect(sandbox.validatePath("pending.txt")).resolves.toBe(
			join(root, "pending.txt"),
		);
	});

	it("allows a file that does not exist yet", async () => {
		await expect(sandbox.validatePath("new.txt")).resolves.toBe(
			join(root, "new.txt"),
		);
	});

	it("allows a new file in directories that do not exist yet", async () => {
		await expect(sandbox.validatePath("x/y/new.txt")).resolves.toBe(
			join(root, "x", "y", "new.txt"),
		);
	});

	it("resolves the empty path and . to the root itself", async () => {
		await expect(sandbox.validatePath("")).resolves.toBe(root);
		await expect(sandbox.validatePath(".")).resolves.toBe(root);
	});
});

describe("validatePath rejects escapes", () => {
	it.each([
		"..",
		"../outside/secret.txt",
		"dir/../../outside/secret.txt",
		"../outside/new.txt",
	])("rejects the traversal %j", async (input) => {
		await expect(sandbox.validatePath(input)).rejects.toThrow(
			/escapes the working directory/,
		);
	});

	it("rejects an absolute path outside the root", async () => {
		await expect(
			sandbox.validatePath(join(outside, "secret.txt")),
		).rejects.toThrow(/escapes the working directory/);
		await expect(sandbox.validatePath("/etc/passwd")).rejects.toThrow(
			/escapes the working directory/,
		);
	});

	it("rejects a sibling dir that shares the root's name as a prefix", async () => {
		mkdirSync(`${root}-evil`);
		await expect(sandbox.validatePath(`${root}-evil/x.txt`)).rejects.toThrow(
			/escapes the working directory/,
		);
	});

	it("rejects a file symlink that points outside", async () => {
		symlinkSync(join(outside, "secret.txt"), join(root, "link.txt"));
		await expect(sandbox.validatePath("link.txt")).rejects.toThrow(
			/resolves via symlink outside/,
		);
	});

	it("rejects an existing file reached through a directory symlink", async () => {
		symlinkSync(outside, join(root, "out"));
		await expect(sandbox.validatePath("out/secret.txt")).rejects.toThrow(
			/resolves via symlink outside/,
		);
	});

	it("rejects a new file inside a directory symlink that points outside", async () => {
		symlinkSync(outside, join(root, "out"));
		await expect(sandbox.validatePath("out/new.txt")).rejects.toThrow(
			/outside the working directory/,
		);
	});

	it("rejects a new file deeper under a directory symlink that points outside", async () => {
		symlinkSync(outside, join(root, "out"));
		await expect(sandbox.validatePath("out/a/b/new.txt")).rejects.toThrow(
			/outside the working directory/,
		);
	});

	it("rejects a dangling symlink whose target is outside", async () => {
		symlinkSync(join(outside, "missing.txt"), join(root, "dangling.txt"));
		await expect(sandbox.validatePath("dangling.txt")).rejects.toThrow(
			/outside the working directory/,
		);
	});
});

describe("validatePath odd input", () => {
	it("rejects a path with a NUL byte", async () => {
		await expect(sandbox.validatePath("a\0b")).rejects.toThrow();
	});
});
