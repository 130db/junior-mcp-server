import { CHATGPT_API_URL, OPENAI_API_URL } from "../auth/constants.js";
import { extractAccountId } from "../auth/jwt.js";
import { refreshAccessToken } from "../auth/oauth.js";
import {
	loadTokens,
	type StoredTokens,
	saveTokens,
} from "../auth/token-store.js";
import { checkRateLimit, recordRateLimit } from "./rate-limit.js";

const DEFAULT_TIMEOUT_MS = 600_000;

/** Reads JUNIOR_TIMEOUT_MS; empty means unset, anything else must be a whole number above 0. */
function parseTimeoutMs(raw: string | undefined): number {
	if (raw === undefined || raw.trim() === "") return DEFAULT_TIMEOUT_MS;
	const value = Number(raw);
	if (!Number.isSafeInteger(value) || value <= 0) {
		throw new Error(
			`JUNIOR_TIMEOUT_MS must be a whole number of milliseconds above 0, got "${raw}"`,
		);
	}
	return value;
}

const TIMEOUT_MS = parseTimeoutMs(process.env.JUNIOR_TIMEOUT_MS);
const MAX_RETRIES = 2;
const RETRYABLE_STATUSES = new Set([502, 503, 504]);

// Resolve config from env vars with defaults
export const config = {
	model: process.env.JUNIOR_MODEL ?? "gpt-5.4",
	reasoningEffort: process.env.JUNIOR_REASONING ?? "high",
};

export interface OpenAIResponse {
	id: string;
	output: Array<{
		type: string;
		id?: string;
		content?: Array<{ type: string; text?: string }>;
		summary?: Array<{ type: string; text?: string }>;
	}>;
	usage?: {
		input_tokens: number;
		output_tokens: number;
		total_tokens: number;
	};
}

interface Credentials {
	apiUrl: string;
	headers: Record<string, string>;
	extraBody: Record<string, unknown>;
}

// Deduplicate concurrent token refreshes — all callers share one in-flight refresh
let tokenRefreshPromise: Promise<StoredTokens> | null = null;

async function refreshAndSaveTokens(
	current: StoredTokens,
): Promise<StoredTokens> {
	if (!tokenRefreshPromise) {
		tokenRefreshPromise = (async () => {
			try {
				const refreshed = await refreshAccessToken(current.refresh_token);
				const updated: StoredTokens = {
					access_token: refreshed.access_token,
					refresh_token: refreshed.refresh_token,
					expires_at: Math.floor(Date.now() / 1000) + refreshed.expires_in,
					chatgpt_account_id: extractAccountId(refreshed.access_token),
				};
				await saveTokens(updated);
				return updated;
			} finally {
				tokenRefreshPromise = null;
			}
		})();
	}
	return tokenRefreshPromise;
}

async function resolveCredentials(): Promise<Credentials> {
	// 1. Env var takes precedence
	const apiKey = process.env.OPENAI_API_KEY;
	if (apiKey) {
		return {
			apiUrl: OPENAI_API_URL,
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${apiKey}`,
			},
			extraBody: {},
		};
	}

	// 2. OAuth tokens
	let tokens: StoredTokens | null = await loadTokens();
	if (!tokens) {
		throw new Error(
			"No credentials found. Either:\n" +
				"  1. Set OPENAI_API_KEY environment variable, or\n" +
				"  2. Run `junior auth login` to authenticate via OpenAI OAuth",
		);
	}

	// Auto-refresh if expiring within 60 seconds
	if (Date.now() >= (tokens.expires_at - 60) * 1000) {
		tokens = await refreshAndSaveTokens(tokens);
	}

	return {
		apiUrl: CHATGPT_API_URL,
		headers: {
			"Content-Type": "application/json",
			Authorization: `Bearer ${tokens.access_token}`,
			"Chatgpt-Account-Id": tokens.chatgpt_account_id,
		},
		extraBody: { store: false, stream: true },
	};
}

async function parseStreamResponse(
	response: Response,
): Promise<OpenAIResponse> {
	const text = await response.text();
	const lines = text.split("\n");

	for (let i = lines.length - 1; i >= 0; i--) {
		const line = lines[i];
		if (line.startsWith("data: ")) {
			const json = line.slice(6);
			try {
				const event = JSON.parse(json);
				if (event.type === "response.completed" && event.response) {
					return event.response as OpenAIResponse;
				}
			} catch {
				// skip malformed lines
			}
		}
	}

	throw new Error("No response.completed event found in stream");
}

export async function callJunior(
	prompt: string,
	reasoningEffort: string,
	systemPrompt?: string,
): Promise<{ text: string; thinkingSummary: string; usage: string }> {
	// Check rate limit before making any API call
	const rateLimitMsg = checkRateLimit();
	if (rateLimitMsg) {
		throw new Error(rateLimitMsg);
	}

	const credentials = await resolveCredentials();

	const body: Record<string, unknown> = {
		model: config.model,
		instructions: systemPrompt ?? "You are a helpful assistant.",
		input: [{ role: "user", content: prompt }],
		reasoning: { effort: reasoningEffort },
		...credentials.extraBody,
	};

	// Only 502/503/504 are retried. A timeout or a network error is reported
	// at once: retrying a request that already ran for minutes only doubles the wait.
	for (let attempt = 0; ; attempt++) {
		if (attempt > 0) {
			await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
		}

		try {
			const response = await fetch(credentials.apiUrl, {
				method: "POST",
				headers: credentials.headers,
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});

			if (!response.ok) {
				const errorBody = await response.text();
				const rejected = new Error(
					`Junior got rejected (${response.status}): ${errorBody}\n` +
						`Model: ${config.model} | Reasoning: ${reasoningEffort}`,
				);
				if (response.status === 429) {
					recordRateLimit(response.headers.get("retry-after"));
				} else if (
					RETRYABLE_STATUSES.has(response.status) &&
					attempt < MAX_RETRIES
				) {
					continue;
				}
				throw rejected;
			}

			// The timeout signal also covers reading the body, where a long answer spends most of its time.
			const data = body.stream
				? await parseStreamResponse(response)
				: ((await response.json()) as OpenAIResponse);

			return extractAnswer(data);
		} catch (error) {
			if (error instanceof Error && error.name === "TimeoutError") {
				throw new Error(
					`Junior timed out after ${TIMEOUT_MS / 1000} s. Set JUNIOR_TIMEOUT_MS (now ${TIMEOUT_MS} ms) to wait longer.`,
				);
			}
			throw error;
		}
	}
}

function extractAnswer(data: OpenAIResponse): {
	text: string;
	thinkingSummary: string;
	usage: string;
} {
	let text = "";
	let thinkingSummary = "";

	for (const block of data.output) {
		if (block.type === "message" && block.content) {
			for (const part of block.content) {
				if (part.type === "output_text" && part.text) {
					text += part.text;
				}
			}
		}
		if (block.type === "reasoning" && block.summary) {
			for (const part of block.summary) {
				if (part.type === "summary_text" && part.text) {
					thinkingSummary += part.text;
				}
			}
		}
	}

	const usage = data.usage
		? `tokens: ${data.usage.input_tokens} in → ${data.usage.output_tokens} out (${data.usage.total_tokens} total)`
		: "usage: unknown";

	return { text, thinkingSummary, usage };
}

export function formatResponse(
	text: string,
	thinkingSummary: string,
	usage: string,
	effort: string,
): string {
	const parts: string[] = [];

	if (thinkingSummary) {
		parts.push(`🧠 Junior's thinking (${effort}):\n${thinkingSummary}`);
	}

	parts.push(`💬 Junior says:\n${text}`);
	parts.push(`📊 ${usage}`);

	return parts.join("\n\n---\n\n");
}
