# 🧑‍💻 Junior — Your OpenAI Intern Inside Claude Code

> "Hey Junior, go figure this out..."

**Junior** is an MCP server that gives Claude Code a sidekick — an OpenAI-powered intern (GPT-5.2-Codex) with extended thinking enabled. Delegate tasks, get second opinions, and let Junior do the heavy lifting while Claude stays in charge.

## Why?

Because two brains are better than one. Claude is your lead dev. Junior is the eager intern who thinks really hard before answering.

## Tools

| Tool                | What it does                             | Reasoning                       |
| ------------------- | ---------------------------------------- | ------------------------------- |
| `ask_junior`        | General-purpose — ask Junior anything    | Configurable (default: high)    |
| `junior_review`     | Code review with deep analysis           | Always high                     |
| `junior_brainstorm` | Creative brainstorming mode              | Always xhigh (maximum thinking) |
| `junior_fetch`      | Fetch a web page and analyze its content | Always medium                   |
| `junior_read`       | Read a file from working directory       | N/A                             |
| `junior_write`      | Create or overwrite a file               | N/A                             |
| `junior_edit`       | Edit a file (search & replace)           | N/A                             |
| `junior_delete`     | Delete a file                            | N/A                             |

## Authentication

Junior supports two authentication methods:

### Option 1: API Key (standard)

Set your OpenAI API key as an environment variable:

```bash
export OPENAI_API_KEY=sk-your-key
```

Uses the standard OpenAI API (`api.openai.com/v1/responses`).

### Option 2: OpenAI OAuth (ChatGPT Plus/Pro subscription)

Log in with your OpenAI account — no API key needed:

```bash
junior auth login
```

This opens your browser for OpenAI's OAuth flow (same as Codex CLI). Tokens are stored in `~/.junior/auth.json`. Uses the ChatGPT backend (`chatgpt.com/backend-api/codex/responses`).

### Auth Precedence

1. `OPENAI_API_KEY` env var (if set, always used)
2. OAuth tokens from `junior auth login`
3. Error with instructions for both options

### CLI Commands

```bash
junior auth login    # Log in via OpenAI OAuth (opens browser)
junior auth logout   # Clear stored OAuth tokens
junior auth status   # Show current authentication method
```

## Setup

### 1. Install it

```bash
cd junior-mcp-server
bun install
bun run test    # vitest, on the Bun runtime
bun run lint    # Biome
```

### 2. Add to Claude Code

With API key:

```bash
claude mcp add junior \
  --env OPENAI_API_KEY=sk-your-key \
  -- bun /absolute/path/to/junior-mcp-server/src/index.ts
```

With OAuth (after running `junior auth login`):

```bash
claude mcp add junior \
  -- bun /absolute/path/to/junior-mcp-server/src/index.ts
```

### 3. Verify

Inside Claude Code:

```
/mcp
```
You should see `junior` connected.

## Usage

Just talk to Claude Code naturally:

- _"ask junior to review this function"_
- _"have junior brainstorm a caching strategy for this API"_
- _"ask junior what it thinks about this architecture"_
- _"get junior to think hard about how to optimize this query"_
- _"ask junior to fetch https://example.com and get the first headline"_

## File Operations

Junior has file system tools sandboxed to the current working directory:

- **`junior_read`** — Read file contents
- **`junior_write`** — Create or overwrite files (auto-creates directories)
- **`junior_edit`** — Search-and-replace edit (old text must match exactly once)
- **`junior_delete`** — Delete a file

All paths are relative to the working directory. Path traversal (`../`) and symlinks escaping the sandbox are rejected.

## Environment Variables

| Variable           | Default         | Description                                                |
| ------------------ | --------------- | ---------------------------------------------------------- |
| `OPENAI_API_KEY`   | (optional)      | OpenAI API key. If not set, uses OAuth tokens              |
| `JUNIOR_MODEL`     | `gpt-5.2-codex` | Which OpenAI model Junior uses                             |
| `JUNIOR_REASONING` | `high`          | Default reasoning effort: `low`, `medium`, `high`, `xhigh` |

## Example: Switch to a cheaper model for simple tasks

```bash
claude mcp add junior-fast \
  --env OPENAI_API_KEY=sk-your-key \
  --env JUNIOR_MODEL=gpt-5.2 \
  --env JUNIOR_REASONING=medium \
  -- bun /path/to/junior-mcp-server/src/index.ts
```

Now you have both `junior` (heavy thinker) and `junior-fast` (quick answers).

## Rate Limiting

If OpenAI returns a 429 (rate limited) response, Junior records the cooldown period from the `Retry-After` header (defaults to 60 seconds if absent). During cooldown, all tool calls return immediately with a message showing the remaining wait time instead of hitting the API. The cooldown resets when the server restarts.

## License

MIT — go wild.
