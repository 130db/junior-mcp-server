import {
	lstat,
	mkdir,
	readFile,
	stat,
	unlink,
	writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";
import { resolveEntryPath, validatePath } from "./sandbox.js";

// --- Read ---

export async function fsRead(filePath: string): Promise<string> {
	const safePath = await validatePath(filePath);
	try {
		const info = await stat(safePath);
		if (info.isDirectory()) {
			throw new Error(`Path is a directory, not a file: ${filePath}`);
		}
		return await readFile(safePath, "utf-8");
	} catch (err: unknown) {
		const code = (err as NodeJS.ErrnoException).code;
		if (code === "ENOENT") {
			throw new Error(`File not found: ${filePath}`);
		}
		throw err;
	}
}

// --- Write ---

export async function fsWrite(
	filePath: string,
	content: string,
): Promise<string> {
	const safePath = await validatePath(filePath);
	await mkdir(dirname(safePath), { recursive: true });
	await writeFile(safePath, content, "utf-8");
	return safePath;
}

// --- Edit (search & replace) ---

export async function fsEdit(
	filePath: string,
	oldText: string,
	newText: string,
): Promise<string> {
	const content = await fsRead(filePath);

	if (!content.includes(oldText)) {
		throw new Error(
			"old_text not found in file. Ensure the text matches exactly (including whitespace and indentation).",
		);
	}

	const occurrences = content.split(oldText).length - 1;
	if (occurrences > 1) {
		throw new Error(
			`Found ${occurrences} occurrences of old_text. Provide more surrounding context to make the match unique.`,
		);
	}

	// A replacer function keeps $& and $$ in newText literal.
	const updated = content.replace(oldText, () => newText);
	const safePath = await validatePath(filePath);
	await writeFile(safePath, updated, "utf-8");
	return updated;
}

// --- Delete ---

export async function fsDelete(filePath: string): Promise<void> {
	// The same sandbox rules as every other tool decide what may be touched...
	await validatePath(filePath);
	try {
		// ...but like rm, delete the entry itself: a symlink goes, its target stays.
		const entryPath = await resolveEntryPath(filePath);
		const info = await lstat(entryPath);
		if (info.isDirectory()) {
			throw new Error(`Path is a directory, not a file: ${filePath}`);
		}
		await unlink(entryPath);
	} catch (err: unknown) {
		const code = (err as NodeJS.ErrnoException).code;
		if (code === "ENOENT") {
			throw new Error(`File not found: ${filePath}`);
		}
		throw err;
	}
}
