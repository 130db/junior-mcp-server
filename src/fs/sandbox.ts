import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";

const sandboxRoot = process.cwd();

export function getSandboxRoot(): string {
	return sandboxRoot;
}

export async function validatePath(inputPath: string): Promise<string> {
	// Resolve to absolute path relative to cwd
	const absolutePath = resolve(sandboxRoot, inputPath);

	// Check resolved path stays within sandbox
	const rel = relative(sandboxRoot, absolutePath);
	if (rel.startsWith("..") || isAbsolute(rel)) {
		throw new Error(
			`Path "${inputPath}" escapes the working directory. All paths must be within: ${sandboxRoot}`,
		);
	}

	// For existing paths, resolve symlinks and re-check containment
	try {
		const realPath = await realpath(absolutePath);
		const realRel = relative(sandboxRoot, realPath);
		if (realRel.startsWith("..") || isAbsolute(realRel)) {
			throw new Error(
				`Path "${inputPath}" resolves via symlink outside the working directory.`,
			);
		}
		return realPath;
	} catch (err: unknown) {
		// File doesn't exist yet (write/create case) — verify parent dir
		if ((err as NodeJS.ErrnoException).code === "ENOENT") {
			const parentDir = dirname(absolutePath);
			try {
				const parentReal = await realpath(parentDir);
				const parentRel = relative(sandboxRoot, parentReal);
				if (parentRel.startsWith("..") || isAbsolute(parentRel)) {
					throw new Error(
						`Parent directory of "${inputPath}" resolves outside the working directory.`,
					);
				}
			} catch {
				// Parent doesn't exist either — will be created by mkdir
				// Re-validate the raw resolved path (no symlinks to worry about)
			}
			return absolutePath;
		}
		throw err;
	}
}
