# 🧑‍💻 Junior — Your OpenAI Intern Inside Claude Code

> "Hey Junior, go figure this out..."

**Junior** is an MCP server that gives Claude Code a sidekick — an OpenAI-powered intern (GPT-5.4) with extended thinking enabled. Delegate tasks, get second opinions, and let Junior do the heavy lifting while Claude stays in charge.

## Why?

Because two brains are better than one. Claude is your lead dev. Junior is the eager intern who thinks really hard before answering.

## Breaking changes in 2.0.0

2.0.0 moves Junior from Node to Bun and tightens the file tools. If you registered Junior with 1.x, redo the registration.

### Runtime

- Junior needs [Bun](https://bun.sh) 1.3.13 or later. Node, pnpm and the `tsc` build are gone.
- There is no `dist/` build any more. Bun runs `src/index.ts` directly.
- `dist/` is no longer gitignored, and `git pull` does not delete an old one. An old `node /path/to/dist/index.js` registration can then keep running the stale 1.x build, sandbox hole included. In a fresh clone it fails.
- Install with `bun install`. A preinstall guard rejects other package managers.
- If `which junior` finds a 1.x global link, it still runs `dist/index.js`. Remove it with the tool that created it, then run `bun link`.
- Bun loads `.env` files (such as `.env` and `.env.local`) from the server's working directory; Node did not. See [Environment Variables](#environment-variables).

Stored OAuth tokens in `~/.junior/auth.json` keep working. You do not need to log in again.

### Migrate from 1.x

1. Install Bun 1.3.13 or later from [bun.sh](https://bun.sh).
2. In the repo, delete the old build and install:

   ```bash
   rm -rf dist
   bun install
   ```

3. Remove the old registration, at the scope you added it with (local is the default):

   ```bash
   claude mcp remove junior --scope local   # or --scope user
   ```

4. Add it again with Bun, as in [Setup](#2-add-to-claude-code):

   ```bash
   claude mcp add --transport stdio junior \
     -- bun /absolute/path/to/junior-mcp-server/src/index.ts
   ```

5. Run `/mcp` in Claude Code and check that `junior` is connected.

### File tools

These changes can make a call that worked in 1.x fail or act differently:

| Call                                                                                     | 1.x                                                                       | 2.0.0              |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------ |
| `junior_write` through a symlinked directory or dangling symlink that points outside cwd | Wrote the file outside cwd                                                | Refused (security) |
| `junior_delete` on a symlink to a file                                                   | Deleted the target, kept the link                                         | Deletes the link   |
| `junior_delete` on a symlink to a directory                                              | Refused as a directory                                                    | Deletes the link   |
| `junior_delete` on a broken symlink                                                      | `File not found`                                                          | Deletes the link   |
| `junior_delete` on a link in a directory that resolves outside cwd, pointing back inside | Deleted the target inside cwd                                             | Refused            |
| `junior_edit` with `$&`, `$$`, `` $` `` or `$'` in `new_text`                            | Expanded as replacement patterns (`$&` became the match, `$$` became `$`) | Inserted literally |

One change only loosens a rule: names that start with two dots, such as `..notes`, are now allowed.

## Tools

| Tool                | What it does                                           | Reasoning                       |
| ------------------- | ------------------------------------------------------ | ------------------------------- |
| `ask_junior`        | General-purpose — ask Junior anything                  | Configurable (default: high)    |
| `junior_review`     | Code review with deep analysis                         | Always high                     |
| `junior_brainstorm` | Creative brainstorming mode                            | Always xhigh (maximum thinking) |
| `junior_fetch`      | Fetch a web page, strip noise, and analyze the content | Always medium                   |
| `junior_read`       | Read a file from working directory                     | N/A                             |
| `junior_write`      | Create or overwrite a file                             | N/A                             |
| `junior_edit`       | Edit a file (search & replace)                         | N/A                             |
| `junior_delete`     | Delete a file                                          | N/A                             |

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

The `junior` command exists after `bun link` (see [Setup](#setup)). Without it, use `bun src/index.ts auth login` from the repo.

## Setup

### 1. Install it

Junior runs on [Bun](https://bun.sh) 1.3.13 or later. There is no build step: Bun runs `src/index.ts` directly.

```bash
cd junior-mcp-server
bun install
bun link        # optional: adds the `junior` command to Bun's global bin (~/.bun/bin)
bun run test    # vitest, on the Bun runtime
bun run lint    # Biome
```

Without `bun link`, run the CLI through Bun from the repo: `bun src/index.ts auth login`.

### 2. Add to Claude Code

With API key:

```bash
claude mcp add --env OPENAI_API_KEY=sk-your-key --transport stdio junior \
  -- bun /absolute/path/to/junior-mcp-server/src/index.ts
```

With OAuth (after running `junior auth login`):

```bash
claude mcp add --transport stdio junior \
  -- bun /absolute/path/to/junior-mcp-server/src/index.ts
```

Both commands register Junior at Claude Code's default scope (local, this project only). Add `--scope user` to use it in every project.

### 3. Verify

Inside Claude Code:

```
/mcp
```
You should see `junior` connected.

### 4. (Optional) Auto-approve Junior tools

By default Claude Code will ask for permission each time it calls a Junior tool. To pre-approve them, create `.claude/settings.local.json` in your project root. See [`docs/claude-settings-example.json`](docs/claude-settings-example.json) for a starting point — copy and adjust to your preference. This file is per-user and should not be committed.

## Usage

Just talk to Claude Code naturally:

- _"ask junior to review this function"_
- _"have junior brainstorm a caching strategy for this API"_
- _"ask junior what it thinks about this architecture"_
- _"get junior to think hard about how to optimize this query"_
- _"ask junior to fetch https://example.com and get the first headline"_

## File Operations

Junior has file system tools sandboxed to the current working directory:

- **`junior_read`** - Read file contents
- **`junior_write`** - Create or overwrite files (auto-creates directories)
- **`junior_edit`** - Search-and-replace edit (old text must match exactly once; new text is inserted literally)
- **`junior_delete`** - Delete a file. On a symlink it removes the link and keeps the target. Directories are refused.

All paths are relative to the working directory. Path traversal (`../`) and symlinks escaping the sandbox are rejected, including a new file written through a symlinked directory or a dangling symlink that points outside. Names that only start with two dots, such as `..notes`, are allowed.

## Environment Variables

| Variable            | Default    | Description                                                                         |
| ------------------- | ---------- | ----------------------------------------------------------------------------------- |
| `OPENAI_API_KEY`    | (optional) | OpenAI API key. If not set, uses OAuth tokens                                       |
| `JUNIOR_MODEL`      | `gpt-5.4`  | Which OpenAI model Junior uses                                                      |
| `JUNIOR_REASONING`  | `high`     | Default reasoning effort: `low`, `medium`, `high`, `xhigh`                          |
| `JUNIOR_TIMEOUT_MS` | `600000`   | Timeout in ms for each OpenAI API call (10 minutes). Must be a whole number above 0 |

Bun also loads `.env` files (such as `.env` and `.env.local`) from the server's working directory, the same directory the file tools are sandboxed to. An `OPENAI_API_KEY` in one of them switches Junior from OAuth to the API key. To turn this off, add `--no-env-file` after `bun` in the `claude mcp add` command.

## Example: Switch to a cheaper model for simple tasks

```bash
claude mcp add \
  --env OPENAI_API_KEY=sk-your-key JUNIOR_MODEL=gpt-5.4-mini JUNIOR_REASONING=medium \
  --transport stdio junior-fast \
  -- bun /absolute/path/to/junior-mcp-server/src/index.ts
```

Now you have both `junior` (heavy thinker) and `junior-fast` (quick answers).

## Rate Limiting & Retries

If OpenAI returns a 429 (rate limited) response, Junior records the cooldown period from the `Retry-After` header (defaults to 60 seconds if absent). During cooldown, the four tools that call OpenAI (`ask_junior`, `junior_review`, `junior_brainstorm`, `junior_fetch`) fail with a message showing the remaining wait time instead of calling the API. The file tools are not affected. The cooldown resets when the server restarts.

Transient **502 / 503 / 504** responses are automatically retried up to twice with a short backoff (1 s, then 2 s) before surfacing the error. A request that hits `JUNIOR_TIMEOUT_MS`, or fails before any response arrives (for example, connection refused), is reported at once and not retried.

## Model History

| Date           | Change                                                                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| April 14, 2026 | `gpt-5.2-codex` removed for ChatGPT OAuth (sign-in) users. Default updated to `gpt-5.4`. API-key users are unaffected. |

> **Note:** `gpt-5.2-codex` was available from April 7, 2026 only for API-key workflows. OAuth users must use `gpt-5.4`, `gpt-5.3-codex`, or `gpt-5.4-mini`. See [Codex models](https://developers.openai.com/codex/models) for the current list.

## License

MIT — go wild.
