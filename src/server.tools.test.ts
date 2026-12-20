import {
	existsSync,
	lstatSync,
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
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from "vitest";

// Bun reads HOME once at startup, Node on every homedir() call. The token path
// comes from homedir(), so it follows the stubbed HOME on both runtimes.
vi.mock("node:os", async (importOriginal) => {
	const os = await importOriginal<typeof import("node:os")>();
	const homedir = () => process.env.HOME ?? os.homedir();
	return { ...os, default: { ...os, homedir }, homedir };
});

const originalCwd = process.cwd();
let base: string;
let root: string;
let outside: string;
let client: Client;
let fetchMock: Mock<typeof fetch>;

const apiReply = {
	id: "resp_1",
	output: [
		{ type: "reasoning", summary: [{ type: "summary_text", text: "Hmm." }] },
		{ type: "message", content: [{ type: "output_text", text: "Done." }] },
	],
	usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 },
};

// The sandbox root is process.cwd() when server.ts is imported, so every test
// imports a fresh server inside its own temp dir.
beforeEach(async () => {
	base = realpathSync(mkdtempSync(join(tmpdir(), "junior-mcp-")));
	root = join(base, "root");
	outside = join(base, "outside");
	mkdirSync(root);
	mkdirSync(outside);
	writeFileSync(join(outside, "secret.txt"), "secret");
	process.chdir(root);

	vi.stubEnv("HOME", base);
	vi.stubEnv("OPENAI_API_KEY", "sk-test");
	vi.stubEnv("JUNIOR_MODEL", undefined);
	vi.stubEnv("JUNIOR_REASONING", undefined);
	fetchMock = vi
		.fn<typeof fetch>()
		.mockImplementation(async () => Response.json(apiReply));
	vi.stubGlobal("fetch", fetchMock);

	vi.resetModules();
	const { server } = await import("./server.js");
	const [clientTransport, serverTransport] =
		InMemoryTransport.createLinkedPair();
	client = new Client({ name: "test", version: "0" });
	await server.connect(serverTransport);
	await client.connect(clientTransport);
});

afterEach(async () => {
	await client.close();
	process.chdir(originalCwd);
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	rmSync(base, { recursive: true, force: true });
});

async function call(
	name: string,
	args: Record<string, unknown>,
): Promise<{ isError: boolean; text: string }> {
	const result = await client.callTool({ name, arguments: args });
	const content = result.content as Array<{ type: string; text?: string }>;
	return {
		isError: result.isError === true,
		text: content.map((part) => part.text ?? "").join("\n"),
	};
}

/** The JSON body of the n-th fetch call. */
function apiBody(n = 0): Record<string, unknown> {
	const init = fetchMock.mock.calls[n]?.[1];
	return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

function expectInvalid(
	result: { isError: boolean; text: string },
	detail?: RegExp,
) {
	expect(result.isError).toBe(true);
	expect(result.text).toMatch(/Input validation error/);
	if (detail) expect(result.text).toMatch(detail);
	expect(fetchMock).not.toHaveBeenCalled();
}

describe("tools/list", () => {
	it("lists all eight tools", async () => {
		const { tools } = await client.listTools();
		expect(tools.map((tool) => tool.name).sort()).toEqual([
			"ask_junior",
			"junior_brainstorm",
			"junior_delete",
			"junior_edit",
			"junior_fetch",
			"junior_read",
			"junior_review",
			"junior_write",
		]);
	});

	it("shows the sandbox root in the file tool descriptions", async () => {
		const { tools } = await client.listTools();
		const read = tools.find((tool) => tool.name === "junior_read");
		expect(read?.description).toContain(`Sandbox: ${root}`);
	});

	it("says junior_fetch sends the page text, not raw HTML", async () => {
		const { tools } = await client.listTools();
		const fetchTool = tools.find((tool) => tool.name === "junior_fetch");
		expect(fetchTool?.description).toContain(
			"strips scripts, styles and comments",
		);
		expect(fetchTool?.description).not.toContain("raw HTML");
	});
});

describe("ask_junior", () => {
	it("sends the prompt with the default effort and formats the reply", async () => {
		const result = await call("ask_junior", { prompt: "Explain X" });
		expect(result.isError).toBe(false);
		expect(result.text).toBe(
			"🧠 Junior's thinking (high):\nHmm.\n\n---\n\n💬 Junior says:\nDone.\n\n---\n\n📊 tokens: 1 in → 2 out (3 total)",
		);
		expect(apiBody()).toMatchObject({
			input: [{ role: "user", content: "Explain X" }],
			reasoning: { effort: "high" },
			instructions: "You are a helpful assistant.",
		});
	});

	it.each(["low", "medium", "high", "xhigh"])(
		"accepts reasoning_effort %s",
		async (effort) => {
			const result = await call("ask_junior", {
				prompt: "p",
				reasoning_effort: effort,
			});
			expect(result.isError).toBe(false);
			expect(apiBody()).toMatchObject({ reasoning: { effort } });
		},
	);

	it("passes system_prompt as instructions", async () => {
		await call("ask_junior", { prompt: "p", system_prompt: "Be brief." });
		expect(apiBody().instructions).toBe("Be brief.");
	});

	it("rejects an unknown reasoning_effort", async () => {
		expectInvalid(
			await call("ask_junior", { prompt: "p", reasoning_effort: "max" }),
			/reasoning_effort/,
		);
	});

	it("rejects a missing prompt", async () => {
		expectInvalid(await call("ask_junior", {}), /prompt/);
	});

	it("rejects an empty prompt with its own message", async () => {
		expectInvalid(
			await call("ask_junior", { prompt: "" }),
			/Give Junior something to work on!/,
		);
	});

	it("rejects a prompt of the wrong type", async () => {
		expectInvalid(await call("ask_junior", { prompt: 42 }), /prompt/);
	});

	it("rejects a system_prompt of the wrong type", async () => {
		expectInvalid(
			await call("ask_junior", { prompt: "p", system_prompt: 1 }),
			/system_prompt/,
		);
	});

	it("ignores unknown keys", async () => {
		const result = await call("ask_junior", { prompt: "p", extra: true });
		expect(result.isError).toBe(false);
		expect(apiBody()).not.toHaveProperty("extra");
	});

	it("turns an API failure into a tool error", async () => {
		fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
		const result = await call("ask_junior", { prompt: "p" });
		expect(result.isError).toBe(true);
		expect(result.text).toMatch(
			/^❌ Junior failed: Junior got rejected \(500\)/,
		);
	});
});

describe("junior_review", () => {
	it("reviews with high effort and passes language and focus on", async () => {
		const result = await call("junior_review", {
			code: "let x = 1",
			language: "typescript",
			focus: "security",
		});
		expect(result.isError).toBe(false);
		const body = apiBody();
		expect(body).toMatchObject({ reasoning: { effort: "high" } });
		const [message] = body.input as Array<{ content: string }>;
		expect(message?.content).toContain("let x = 1");
		expect(message?.content).toContain("typescript");
		expect(message?.content).toContain("security");
	});

	it("needs only the code", async () => {
		expect((await call("junior_review", { code: "x" })).isError).toBe(false);
	});

	it.each([
		["missing code", {}, /code/],
		["empty code", { code: "" }, /code/],
		["code of the wrong type", { code: ["x"] }, /code/],
		["language of the wrong type", { code: "x", language: 1 }, /language/],
		["focus of the wrong type", { code: "x", focus: false }, /focus/],
	])("rejects %s", async (_label, args, detail) => {
		expectInvalid(await call("junior_review", args), detail);
	});
});

describe("junior_brainstorm", () => {
	it("brainstorms with xhigh effort", async () => {
		const result = await call("junior_brainstorm", {
			topic: "names",
			constraints: "short",
		});
		expect(result.isError).toBe(false);
		expect(apiBody()).toMatchObject({ reasoning: { effort: "xhigh" } });
	});

	it.each([
		["missing topic", {}, /topic/],
		["empty topic", { topic: "" }, /topic/],
		[
			"constraints of the wrong type",
			{ topic: "t", constraints: 3 },
			/constraints/,
		],
	])("rejects %s", async (_label, args, detail) => {
		expectInvalid(await call("junior_brainstorm", args), detail);
	});
});

describe("junior_fetch", () => {
	it("fetches the page and asks Junior about it with medium effort", async () => {
		fetchMock.mockImplementation(async (input) =>
			String(input) === "https://example.com/"
				? new Response("<h1>Title</h1>")
				: Response.json(apiReply),
		);
		const result = await call("junior_fetch", {
			url: "https://example.com/",
			prompt: "Get the headline",
		});
		expect(result.isError).toBe(false);
		expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://example.com/");
		const body = apiBody(1);
		expect(body).toMatchObject({ reasoning: { effort: "medium" } });
		const [message] = body.input as Array<{ content: string }>;
		expect(message?.content).toContain("Get the headline");
		expect(message?.content).toContain("<h1>Title</h1>");
	});

	it("strips scripts, styles and comments and calls the rest text content", async () => {
		const page = [
			'<script type="module">track("a < b")</script>',
			"<SCRIPT>alert(1)</SCRIPT>",
			"<style>h1 { color: red }</style>",
			"<!-- hidden\nnote -->",
			"<h1>Title</h1>",
		].join("\n");
		fetchMock.mockImplementation(async (input) =>
			String(input) === "https://example.com/"
				? new Response(page)
				: Response.json(apiReply),
		);
		await call("junior_fetch", {
			url: "https://example.com/",
			prompt: "Get the headline",
		});

		const body = apiBody(1);
		const [message] = body.input as Array<{ content: string }>;
		expect(message?.content).toBe(
			"Get the headline\n\nHere is the content from https://example.com/:\n\n<h1>Title</h1>",
		);
		expect(body.instructions).toContain(
			"the text content of a fetched web page",
		);
		expect(body.instructions).not.toContain("raw HTML");
	});

	it("reports a page that fails to load", async () => {
		fetchMock.mockResolvedValue(
			new Response("", { status: 404, statusText: "Not Found" }),
		);
		const result = await call("junior_fetch", {
			url: "https://example.com/missing",
			prompt: "p",
		});
		expect(result.isError).toBe(true);
		expect(result.text).toBe(
			"❌ Junior's fetch failed: Failed to fetch https://example.com/missing: 404 Not Found",
		);
	});

	it.each([
		[
			"a URL that is not a URL",
			{ url: "not a url", prompt: "p" },
			/Must be a valid URL/,
		],
		["a missing url", { prompt: "p" }, /url/],
		[
			"an empty prompt",
			{ url: "https://example.com", prompt: "" },
			/Tell Junior what to look for!/,
		],
	])("rejects %s", async (_label, args, detail) => {
		expectInvalid(await call("junior_fetch", args), detail);
	});
});

describe("file tools through the sandbox", () => {
	it("writes, reads, edits and deletes a file", async () => {
		const written = await call("junior_write", {
			path: "notes/a.txt",
			content: "one two",
		});
		expect(written).toEqual({
			isError: false,
			text: `✅ Written: ${join(root, "notes", "a.txt")}`,
		});

		expect(await call("junior_read", { path: "notes/a.txt" })).toEqual({
			isError: false,
			text: "one two",
		});

		expect(
			await call("junior_edit", {
				path: "notes/a.txt",
				old_text: "two",
				new_text: "three",
			}),
		).toEqual({ isError: false, text: "✅ Edited: notes/a.txt" });
		expect(readFileSync(join(root, "notes", "a.txt"), "utf-8")).toBe(
			"one three",
		);

		expect(await call("junior_delete", { path: "notes/a.txt" })).toEqual({
			isError: false,
			text: "✅ Deleted: notes/a.txt",
		});
		expect(existsSync(join(root, "notes", "a.txt"))).toBe(false);
	});

	it("allows writing an empty file", async () => {
		expect(
			(await call("junior_write", { path: "empty.txt", content: "" })).isError,
		).toBe(false);
		expect(readFileSync(join(root, "empty.txt"), "utf-8")).toBe("");
	});

	it.each([
		["junior_read", { path: "../outside/secret.txt" }, "❌ Read failed:"],
		[
			"junior_write",
			{ path: "../outside/new.txt", content: "x" },
			"❌ Write failed:",
		],
		[
			"junior_edit",
			{ path: "../outside/secret.txt", old_text: "secret", new_text: "x" },
			"❌ Edit failed:",
		],
		["junior_delete", { path: "../outside/secret.txt" }, "❌ Delete failed:"],
	])("%s refuses a path outside the sandbox", async (tool, args, prefix) => {
		const result = await call(tool, args);
		expect(result.isError).toBe(true);
		expect(result.text.startsWith(prefix)).toBe(true);
		expect(result.text).toMatch(/escapes the working directory/);
		expect(readFileSync(join(outside, "secret.txt"), "utf-8")).toBe("secret");
		expect(existsSync(join(outside, "new.txt"))).toBe(false);
	});

	it("junior_delete removes a symlink and keeps its target", async () => {
		writeFileSync(join(root, "target.txt"), "keep me");
		symlinkSync(join(root, "target.txt"), join(root, "link.txt"));
		expect(await call("junior_delete", { path: "link.txt" })).toEqual({
			isError: false,
			text: "✅ Deleted: link.txt",
		});
		expect(() => lstatSync(join(root, "link.txt"))).toThrow(/ENOENT/);
		expect(readFileSync(join(root, "target.txt"), "utf-8")).toBe("keep me");
	});

	it("junior_write refuses a new file through a symlink that points outside", async () => {
		symlinkSync(outside, join(root, "out"));
		const result = await call("junior_write", {
			path: "out/new.txt",
			content: "x",
		});
		expect(result.isError).toBe(true);
		expect(existsSync(join(outside, "new.txt"))).toBe(false);
	});

	it("reports a missing file as a tool error", async () => {
		expect(await call("junior_read", { path: "missing.txt" })).toEqual({
			isError: true,
			text: "❌ Read failed: File not found: missing.txt",
		});
	});

	it("reports an edit that does not match as a tool error", async () => {
		writeFileSync(join(root, "a.txt"), "abc");
		const result = await call("junior_edit", {
			path: "a.txt",
			old_text: "zzz",
			new_text: "y",
		});
		expect(result.isError).toBe(true);
		expect(result.text).toMatch(/^❌ Edit failed: old_text not found/);
	});

	it.each([
		["junior_read", {}, /path/],
		["junior_read", { path: "" }, /path/],
		["junior_read", { path: 1 }, /path/],
		["junior_write", { path: "a.txt" }, /content/],
		["junior_write", { path: "a.txt", content: 5 }, /content/],
		["junior_edit", { path: "a.txt", old_text: "", new_text: "x" }, /old_text/],
		["junior_edit", { path: "a.txt", old_text: "a" }, /new_text/],
		["junior_delete", { path: "" }, /path/],
	])("%s rejects invalid input %j", async (tool, args, detail) => {
		expectInvalid(await call(tool, args), detail);
	});

	it("ignores unknown keys on file tools", async () => {
		writeFileSync(join(root, "a.txt"), "hi");
		expect(await call("junior_read", { path: "a.txt", mode: "raw" })).toEqual({
			isError: false,
			text: "hi",
		});
	});
});
