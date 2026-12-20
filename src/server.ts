import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { callJunior, config, formatResponse } from "./api/openai.js";
import { fsDelete, fsEdit, fsRead, fsWrite } from "./fs/operations.js";
import { getSandboxRoot } from "./fs/sandbox.js";

// Bun runs src/ directly and package.json sits one level up, so every bump shows up here.
const { version } = JSON.parse(
	readFileSync(new URL("../package.json", import.meta.url), "utf-8"),
) as { version: string };

export const server = new McpServer({
	name: "junior-mcp-server",
	version,
});

// === Tool 1: ask_junior ===

server.registerTool(
	"ask_junior",
	{
		title: "Ask Junior",
		description: `Send a task to Junior, your OpenAI-powered intern (${config.model}).
Junior uses extended thinking (reasoning effort: configurable) to work through problems carefully.

Great for:
- Getting a second opinion on code, architecture, or bugs
- Offloading research or analysis tasks
- Having Junior think through complex problems step-by-step
- Code review from a different model's perspective

Args:
  - prompt (string): What you want Junior to work on
  - reasoning_effort (string): How hard Junior should think — "low", "medium", "high", or "xhigh" (default: "${config.reasoningEffort}")
  - system_prompt (string, optional): Extra instructions for Junior's behavior

Returns: Junior's response with thinking summary and token usage.`,
		inputSchema: {
			prompt: z
				.string()
				.min(1, "Give Junior something to work on!")
				.describe("The task or question for Junior"),
			reasoning_effort: z
				.enum(["low", "medium", "high", "xhigh"])
				.default(config.reasoningEffort as "low" | "medium" | "high" | "xhigh")
				.describe("How hard Junior should think"),
			system_prompt: z
				.string()
				.optional()
				.describe("Optional system/developer instructions for Junior"),
		},
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
	},
	async (params) => {
		try {
			const effort = params.reasoning_effort ?? config.reasoningEffort;
			const result = await callJunior(
				params.prompt,
				effort,
				params.system_prompt,
			);

			return {
				content: [
					{
						type: "text" as const,
						text: formatResponse(
							result.text,
							result.thinkingSummary,
							result.usage,
							effort,
						),
					},
				],
			};
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : String(error);
			return {
				content: [{ type: "text" as const, text: `❌ Junior failed: ${msg}` }],
				isError: true,
			};
		}
	},
);

// === Tool 2: junior_review ===

server.registerTool(
	"junior_review",
	{
		title: "Junior Code Review",
		description: `Have Junior do a code review with deep thinking.
Junior will analyze the code for bugs, security issues, performance problems, and style.
Always uses "high" reasoning effort for thorough analysis.

Args:
  - code (string): The code to review
  - language (string, optional): Programming language for context
  - focus (string, optional): What to focus on — e.g., "security", "performance", "readability"

Returns: Detailed code review with thinking process.`,
		inputSchema: {
			code: z.string().min(1).describe("The code to review"),
			language: z
				.string()
				.optional()
				.describe('Programming language (e.g., "typescript", "python")'),
			focus: z
				.string()
				.optional()
				.describe(
					'Review focus area (e.g., "security", "performance", "readability")',
				),
		},
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	async (params) => {
		const langHint = params.language ? ` (${params.language})` : "";
		const focusHint = params.focus
			? `\nFocus especially on: ${params.focus}`
			: "";

		const systemPrompt =
			"You are a senior code reviewer. Be thorough, specific, and constructive. " +
			"Point out bugs, security issues, performance problems, and suggest improvements. " +
			"Use code examples in your suggestions.";

		const prompt = `Review this code${langHint}:${focusHint}\n\n\`\`\`\n${params.code}\n\`\`\``;

		try {
			const result = await callJunior(prompt, "high", systemPrompt);
			return {
				content: [
					{
						type: "text" as const,
						text: formatResponse(
							result.text,
							result.thinkingSummary,
							result.usage,
							"high",
						),
					},
				],
			};
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : String(error);
			return {
				content: [
					{
						type: "text" as const,
						text: `❌ Junior's review failed: ${msg}`,
					},
				],
				isError: true,
			};
		}
	},
);

// === Tool 3: junior_brainstorm ===

server.registerTool(
	"junior_brainstorm",
	{
		title: "Junior Brainstorm",
		description: `Have Junior brainstorm ideas with maximum thinking power (xhigh reasoning).
Great for architecture decisions, naming things, or exploring approaches.

Args:
  - topic (string): What to brainstorm about
  - constraints (string, optional): Any constraints or requirements to consider

Returns: Creative ideas with deep reasoning process visible.`,
		inputSchema: {
			topic: z.string().min(1).describe("What to brainstorm about"),
			constraints: z
				.string()
				.optional()
				.describe("Any constraints or requirements"),
		},
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
	},
	async (params) => {
		const constraintHint = params.constraints
			? `\n\nConstraints to consider:\n${params.constraints}`
			: "";

		const systemPrompt =
			"You are a creative technical thinker. Generate multiple diverse approaches. " +
			"For each idea, explain the tradeoffs. Be bold and creative, but practical. " +
			"Rank your suggestions by what you'd actually recommend.";

		const prompt = `Brainstorm: ${params.topic}${constraintHint}`;

		try {
			const result = await callJunior(prompt, "xhigh", systemPrompt);
			return {
				content: [
					{
						type: "text" as const,
						text: formatResponse(
							result.text,
							result.thinkingSummary,
							result.usage,
							"xhigh",
						),
					},
				],
			};
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : String(error);
			return {
				content: [
					{
						type: "text" as const,
						text: `❌ Junior's brainstorm failed: ${msg}`,
					},
				],
				isError: true,
			};
		}
	},
);

// === Tool 4: junior_fetch ===

server.registerTool(
	"junior_fetch",
	{
		title: "Junior Fetch",
		description: `Have Junior fetch a web page and analyze its content.
Fetches the URL, strips scripts, styles and comments, and sends the rest to Junior with your prompt.
Uses "medium" reasoning effort since web extraction is usually straightforward.

Args:
  - url (string): The URL to fetch
  - prompt (string): What to extract or analyze from the page

Returns: Junior's analysis of the web content.`,
		inputSchema: {
			url: z.string().url("Must be a valid URL").describe("The URL to fetch"),
			prompt: z
				.string()
				.min(1, "Tell Junior what to look for!")
				.describe("What to extract or analyze from the page"),
		},
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: true,
		},
	},
	async (params) => {
		const systemPrompt =
			"You are a web content analyst. You receive the text content of a fetched web page. " +
			"Extract the requested information clearly and concisely. " +
			"Ignore navigation, ads, and other boilerplate — focus on the main content.";

		try {
			const response = await fetch(params.url);
			if (!response.ok) {
				throw new Error(
					`Failed to fetch ${params.url}: ${response.status} ${response.statusText}`,
				);
			}
			const html = await response.text();
			// Strip scripts, styles, and comments before sending to Junior — reduces noise and token cost
			const content = html
				.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
				.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
				.replace(/<!--[\s\S]*?-->/g, "")
				.trim();
			const prompt = `${params.prompt}\n\nHere is the content from ${params.url}:\n\n${content}`;

			const result = await callJunior(prompt, "medium", systemPrompt);
			return {
				content: [
					{
						type: "text" as const,
						text: formatResponse(
							result.text,
							result.thinkingSummary,
							result.usage,
							"medium",
						),
					},
				],
			};
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : String(error);
			return {
				content: [
					{
						type: "text" as const,
						text: `❌ Junior's fetch failed: ${msg}`,
					},
				],
				isError: true,
			};
		}
	},
);

// === Tool 5: junior_read ===

server.registerTool(
	"junior_read",
	{
		title: "Junior Read File",
		description: `Read a file's contents from the working directory.

Sandbox: ${getSandboxRoot()}

Args:
  - path (string): Relative path to the file (e.g., "src/index.ts")

Returns: File contents as text.`,
		inputSchema: {
			path: z.string().min(1).describe("Relative path to the file"),
		},
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	async (params) => {
		try {
			const content = await fsRead(params.path);
			return {
				content: [{ type: "text" as const, text: content }],
			};
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : String(error);
			return {
				content: [{ type: "text" as const, text: `❌ Read failed: ${msg}` }],
				isError: true,
			};
		}
	},
);

// === Tool 6: junior_write ===

server.registerTool(
	"junior_write",
	{
		title: "Junior Write File",
		description: `Create or overwrite a file. Creates parent directories automatically.

Sandbox: ${getSandboxRoot()}

Args:
  - path (string): Relative path to the file (e.g., "src/utils.ts")
  - content (string): The file contents to write

Returns: Confirmation with the absolute path written.`,
		inputSchema: {
			path: z.string().min(1).describe("Relative path to the file"),
			content: z.string().describe("The file contents to write"),
		},
		annotations: {
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	async (params) => {
		try {
			const absolutePath = await fsWrite(params.path, params.content);
			return {
				content: [
					{
						type: "text" as const,
						text: `✅ Written: ${absolutePath}`,
					},
				],
			};
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : String(error);
			return {
				content: [{ type: "text" as const, text: `❌ Write failed: ${msg}` }],
				isError: true,
			};
		}
	},
);

// === Tool 7: junior_edit ===

server.registerTool(
	"junior_edit",
	{
		title: "Junior Edit File",
		description: `Edit a file using exact search-and-replace. Finds old_text in the file and replaces it with new_text. The old_text must appear exactly once in the file.

Sandbox: ${getSandboxRoot()}

Args:
  - path (string): Relative path to the file
  - old_text (string): Exact text to find (must match exactly once)
  - new_text (string): Replacement text

Returns: Confirmation. Fails if old_text is not found or matches multiple times.`,
		inputSchema: {
			path: z.string().min(1).describe("Relative path to the file"),
			old_text: z
				.string()
				.min(1)
				.describe("Exact text to find in the file (must be unique)"),
			new_text: z.string().describe("Text to replace it with"),
		},
		annotations: {
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: false,
			openWorldHint: false,
		},
	},
	async (params) => {
		try {
			await fsEdit(params.path, params.old_text, params.new_text);
			return {
				content: [
					{
						type: "text" as const,
						text: `✅ Edited: ${params.path}`,
					},
				],
			};
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : String(error);
			return {
				content: [{ type: "text" as const, text: `❌ Edit failed: ${msg}` }],
				isError: true,
			};
		}
	},
);

// === Tool 8: junior_delete ===

server.registerTool(
	"junior_delete",
	{
		title: "Junior Delete File",
		description: `Delete a file from the working directory.

Sandbox: ${getSandboxRoot()}

Args:
  - path (string): Relative path to the file to delete

Returns: Confirmation. Fails if the file doesn't exist or is a directory.`,
		inputSchema: {
			path: z.string().min(1).describe("Relative path to the file"),
		},
		annotations: {
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: false,
			openWorldHint: false,
		},
	},
	async (params) => {
		try {
			await fsDelete(params.path);
			return {
				content: [
					{
						type: "text" as const,
						text: `✅ Deleted: ${params.path}`,
					},
				],
			};
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : String(error);
			return {
				content: [{ type: "text" as const, text: `❌ Delete failed: ${msg}` }],
				isError: true,
			};
		}
	},
);

export async function startServer(): Promise<void> {
	const transport = new StdioServerTransport();
	await server.connect(transport);
	console.error(
		"🧑‍💻 Junior is ready! Model:",
		config.model,
		"| Default reasoning:",
		config.reasoningEffort,
	);
}
