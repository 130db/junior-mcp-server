# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Run Commands

```bash
bun install           # Install dependencies
bun start             # Run the MCP server from source (bun src/index.ts)
bun run dev           # Watch mode, restarts on file changes
bun run typecheck     # Type-check with tsc, tests included (no emit)
bun run test          # Run the vitest suite once, on the Bun runtime
bun run lint          # Biome check (must report zero errors and warnings)
```

Tests run with vitest, lint and formatting with Biome.

## What This Project Is

Junior is an MCP (Model Context Protocol) server that acts as a sidecar to Claude Code — delegating tasks to OpenAI's GPT-5.4 with extended thinking. It exposes tools over stdio:

| Tool                | Purpose                                             | Reasoning Effort             |
| ------------------- | --------------------------------------------------- | ---------------------------- |
| `ask_junior`        | General-purpose task delegation                     | Configurable (default: high) |
| `junior_review`     | Code review with senior-reviewer system prompt      | Fixed: high                  |
| `junior_brainstorm` | Creative brainstorming                              | Fixed: xhigh (maximum)       |
| `junior_fetch`      | Fetch a web page and analyze its content            | Fixed: medium                |
| `junior_read`       | Read a file's contents (sandboxed to cwd)           | N/A (no AI call)             |
| `junior_write`      | Create or overwrite a file (sandboxed to cwd)       | N/A (no AI call)             |
| `junior_edit`       | Edit a file via search & replace (sandboxed to cwd) | N/A (no AI call)             |
| `junior_delete`     | Delete a file (sandboxed to cwd)                    | N/A (no AI call)             |

## Architecture

Modular structure, run directly from `src/` by Bun:

```
src/
  index.ts                  # CLI dispatcher: no args → MCP server, auth subcommands → CLI
  server.ts                 # MCP server + 8 tool registrations, exports startServer()
  auth/
    constants.ts            # OAuth endpoints, client ID, scopes, API URLs, token paths
    jwt.ts                  # JWT decode (zero deps, uses Buffer)
    token-store.ts          # Read/write ~/.junior/auth.json
    oauth.ts                # PKCE helpers: build URL, exchange code, refresh tokens
  api/
    openai.ts               # callJunior(), formatResponse(), resolveCredentials()
    rate-limit.ts            # In-memory 429 rate limit tracker with Retry-After parsing
  cli/
    auth.ts                 # login/logout/status command handlers
  fs/
    sandbox.ts              # Path validation & working-directory sandbox
    operations.ts           # CRUD: fsRead, fsWrite, fsEdit, fsDelete
```

Key modules:

1. **API** (`src/api/openai.ts`) — `resolveCredentials()` picks auth method (env var → standard API, OAuth tokens → ChatGPT backend), `callJunior()` makes the HTTP call, `formatResponse()` assembles output
2. **Rate Limiter** (`src/api/rate-limit.ts`) — In-memory rate limit tracker. Records 429 responses with `Retry-After` parsing, blocks subsequent calls until cooldown expires. Resets on server restart.
3. **Auth** (`src/auth/`) — OAuth PKCE flow, JWT decoding, token storage in `~/.junior/auth.json`
4. **File System** (`src/fs/`) — `sandbox.ts` validates paths stay within `process.cwd()` (symlink-safe), `operations.ts` provides `fsRead`, `fsWrite`, `fsEdit`, `fsDelete`
5. **MCP server** (`src/server.ts`) — registers tools with Zod schemas and tool annotations, connects via `StdioServerTransport`
6. **CLI** (`src/cli/auth.ts`) — `junior auth login` opens browser for OAuth, `junior auth logout` clears tokens, `junior auth status` shows current method

## Key Conventions

- **ES Modules** — `"type": "module"` in package.json, ES2022 target/module
- **Strict TypeScript** — strict mode enabled in tsconfig
- **No build step** - Bun runs the TypeScript sources directly; `tsc` only type-checks
- **Tool annotations** — each tool declares `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`
- **Error handling** — all tool handlers wrap in try/catch and return `isError: true` on failure
- **OpenAI "developer" role** — system prompts use `role: "developer"` (not "system") per OpenAI Responses API

## File System Sandbox

All file tools (`junior_read`, `junior_write`, `junior_edit`, `junior_delete`) are sandboxed to `process.cwd()`. Path traversal (`..`), absolute paths outside cwd, and symlinks pointing outside cwd are rejected. Parent directories are created automatically on write.

## Environment Variables

| Variable            | Required | Default   | Description                                                                         |
| ------------------- | -------- | --------- | ----------------------------------------------------------------------------------- |
| `OPENAI_API_KEY`    | No       | —         | OpenAI API key. If not set, uses OAuth tokens from `junior auth login`              |
| `JUNIOR_MODEL`      | No       | `gpt-5.4` | Model to use                                                                        |
| `JUNIOR_REASONING`  | No       | `high`    | Default reasoning effort (`low`/`medium`/`high`/`xhigh`)                            |
| `JUNIOR_TIMEOUT_MS` | No       | `600000`  | Timeout in ms for each OpenAI API call (10 minutes). Must be a whole number above 0 |

## Claude Code Integration

With API key:

```bash
claude mcp add --env OPENAI_API_KEY=sk-your-key --transport stdio junior \
  -- bun /absolute/path/to/src/index.ts
```

With OAuth (after `junior auth login`):

```bash
claude mcp add --transport stdio junior \
  -- bun /absolute/path/to/src/index.ts
```

Bun loads `.env` files (such as `.env` and `.env.local`) from the server's working directory (the sandbox root). Add `--no-env-file` after `bun` to turn that off.

### Git Commit & Pull Request Guidelines

Pattern: `<type>(<optional scope>)!: <Capitalized description>`
Regex: `^(feat|fix|perf|test|docs|refactor|build|ci|chore|revert)(\([a-zA-Z0-9 ]+\))?!?: [A-Z].+[^.]$`

- Commit messages MUST be single-line only: just the title, no body, no blank lines.
- Format: `<type>(<optional scope>)!: <Capitalized description>` with allowed types `feat`, `fix`, `perf`, `test`, `docs`, `refactor`, `build`, `ci`, `chore`, `revert`.
- Use `!` before colon only for breaking changes. Keep descriptions capitalized without trailing period.
- Example: `feat(api): Add category filter`
- Do NOT append `Co-Authored-By` or any other trailers to commit messages.
- PRs should include: summary, linked issues, steps to test, notes on migrations, config changes.
- CI readiness: ensure `bun run test` and `bun run lint` pass locally before requesting review.

## Rules

- After implementing or removing any feature, update relevant documentation like README.md or CLAUDE.md.
- Use Biome for formatting and linting, never ESLint
- Use bun, never npm, yarn or pnpm

## Using Junior as a Sub-Agent

Delegate to Junior as a sub-agent in these situations:

### When to use `ask_junior`

- **Complex coding tasks with large context** — Junior supports up to 400K tokens of context. When you need to analyze, refactor, or reason about large codebases, pass the full context to Junior and let him think through it.
- **Second opinion on architecture or implementation** — Before committing to a complex approach, ask Junior to evaluate tradeoffs.
- **Deep analysis that benefits from extended thinking** — Use `reasoning_effort: "xhigh"` for problems that need careful, step-by-step reasoning.

### When to use `junior_review`

- **Code review** — After writing or modifying code, pass it to `junior_review` for a thorough review. Junior will analyze for bugs, security issues, performance problems, and style.
- **Pre-commit sanity check** — Before committing complex changes, have Junior review the diff to catch issues you might have missed.
- **Focused reviews** — Use the `focus` parameter to target specific concerns like `"security"`, `"performance"`, or `"readability"`.

### When to use `junior_brainstorm`

- **Architecture and design decisions** — When facing multiple valid approaches, let Junior brainstorm with maximum thinking power (xhigh) and rank options by recommendation.
- **Naming and API design** — When naming things or designing interfaces, Junior can generate diverse options with tradeoff analysis.
- **Exploring solutions to hard problems** — When you're stuck or want creative alternatives, describe the problem and constraints and let Junior think deeply.

### When to use `junior_fetch`

- **Web search and research** — When you need to look up documentation, API references, changelogs, or any web content, delegate to `junior_fetch` instead of fetching yourself. Junior will fetch the page and extract the relevant information.

### When to use file tools (`junior_read`, `junior_write`, `junior_edit`, `junior_delete`)

- **When delegating multi-step tasks to Junior** — Use `ask_junior` to analyze code, then apply Junior's suggested changes using `junior_edit` or `junior_write`. This lets Junior act as a full sub-agent: think → then apply.
- **When Junior needs to read files you haven't loaded** — Instead of reading a file yourself and pasting it into an `ask_junior` prompt, use `junior_read` to grab the content, then pass it along. Useful when you don't know which files Junior will need upfront.
- **When applying Junior's output to disk** — After `ask_junior` returns code suggestions or generated files, use `junior_write` to write them directly rather than copying content through your own Write tool.
- **Do NOT use these for your own file operations** — You already have Read, Write, Edit tools. Junior's file tools are for workflows where Junior is involved in deciding what to read or write.

### How to delegate effectively

- Provide full context in the prompt — include relevant code, file contents, error messages, and constraints. Junior has a 400K token context window, so don't be shy about including everything he needs.
- Be specific about what you want back — "analyze this code for performance issues" is better than "look at this code."
- Use Junior as a sub-agent, not a replacement — delegate the task, review the result, then act on it yourself.
