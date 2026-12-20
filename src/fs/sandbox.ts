import { lstat, readlink, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

const sandboxRoot = process.cwd();

/** Symlink hops followed while checking a path that does not exist yet. */
const MAX_LINK_HOPS = 40;

export function getSandboxRoot(): string {
	return sandboxRoot;
}

function isInsideSandbox(path: string): boolean {
	const rel = relative(sandboxRoot, path);
	return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function isNotFound(err: unknown): boolean {
	return (err as NodeJS.ErrnoException).code === "ENOENT";
}

async function isSymlink(path: string): Promise<boolean> {
	try {
		return (await lstat(path)).isSymbolicLink();
	} catch (err: unknown) {
		if (isNotFound(err)) return false;
		throw err;
	}
}

/**
 * A path that does not exist yet (the write case) is created under its
 * nearest existing ancestor, so that ancestor must resolve inside the
 * sandbox. A dangling symlink on the way would be followed by the write, so
 * its target is checked the same way.
 */
async function assertNewPathStaysInside(
	absolutePath: string,
	inputPath: string,
): Promise<void> {
	let current = absolutePath;
	let hops = 0;
	for (;;) {
		let real: string | undefined;
		try {
			real = await realpath(current);
		} catch (err: unknown) {
			if (!isNotFound(err)) throw err;
		}
		if (real !== undefined) {
			if (!isInsideSandbox(real)) {
				throw new Error(
					`Path "${inputPath}" resolves outside the working directory.`,
				);
			}
			return;
		}

		if (await isSymlink(current)) {
			hops += 1;
			if (hops > MAX_LINK_HOPS) {
				throw new Error(`Path "${inputPath}" has too many symlinks.`);
			}
			current = resolve(dirname(current), await readlink(current));
			continue;
		}

		const parent = dirname(current);
		if (parent === current) return;
		current = parent;
	}
}

export async function validatePath(inputPath: string): Promise<string> {
	// Resolve to absolute path relative to cwd
	const absolutePath = resolve(sandboxRoot, inputPath);

	// Check resolved path stays within sandbox
	if (!isInsideSandbox(absolutePath)) {
		throw new Error(
			`Path "${inputPath}" escapes the working directory. All paths must be within: ${sandboxRoot}`,
		);
	}

	// For existing paths, resolve symlinks and re-check containment
	let realPath: string;
	try {
		realPath = await realpath(absolutePath);
	} catch (err: unknown) {
		if (!isNotFound(err)) throw err;
		await assertNewPathStaysInside(absolutePath, inputPath);
		return absolutePath;
	}

	if (!isInsideSandbox(realPath)) {
		throw new Error(
			`Path "${inputPath}" resolves via symlink outside the working directory.`,
		);
	}
	return realPath;
}
