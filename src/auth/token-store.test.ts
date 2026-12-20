import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Bun reads HOME once at startup, Node on every homedir() call. The token path
// comes from homedir(), so it follows the stubbed HOME on both runtimes.
vi.mock("node:os", async (importOriginal) => {
	const os = await importOriginal<typeof import("node:os")>();
	const homedir = () => process.env.HOME ?? os.homedir();
	return { ...os, default: { ...os, homedir }, homedir };
});

type TokenStore = typeof import("./token-store.js");

let home: string;
let tokenPath: string;
let store: TokenStore;

const tokens = {
	access_token: "a",
	refresh_token: "r",
	expires_at: 1_800_000_000,
	chatgpt_account_id: "acct_1",
};

// TOKEN_PATH comes from homedir() at import time, so HOME points at a temp dir
// before a fresh import. The real ~/.junior/auth.json is never touched.
beforeEach(async () => {
	home = realpathSync(mkdtempSync(join(tmpdir(), "junior-home-")));
	tokenPath = join(home, ".junior", "auth.json");
	vi.stubEnv("HOME", home);
	vi.resetModules();
	const constants = await import("./constants.js");
	expect(constants.TOKEN_DIR).toBe(join(home, ".junior"));
	expect(constants.TOKEN_PATH).toBe(tokenPath);
	store = await import("./token-store.js");
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(home, { recursive: true, force: true });
});

describe("loadTokens", () => {
	it("returns null when nothing is stored", async () => {
		await expect(store.loadTokens()).resolves.toBeNull();
	});

	it("returns null for a file that is not JSON", async () => {
		mkdirSync(join(home, ".junior"));
		writeFileSync(tokenPath, "{broken");
		await expect(store.loadTokens()).resolves.toBeNull();
	});

	it("reads stored tokens", async () => {
		mkdirSync(join(home, ".junior"));
		writeFileSync(tokenPath, JSON.stringify(tokens));
		await expect(store.loadTokens()).resolves.toEqual(tokens);
	});
});

describe("saveTokens", () => {
	it("creates the directory and writes owner-only JSON", async () => {
		await store.saveTokens(tokens);
		expect(JSON.parse(readFileSync(tokenPath, "utf-8"))).toEqual(tokens);
		expect(statSync(tokenPath).mode & 0o777).toBe(0o600);
	});

	it("round-trips through loadTokens", async () => {
		await store.saveTokens(tokens);
		await expect(store.loadTokens()).resolves.toEqual(tokens);
	});

	it("replaces earlier tokens", async () => {
		await store.saveTokens(tokens);
		await store.saveTokens({ ...tokens, access_token: "b" });
		await expect(store.loadTokens()).resolves.toMatchObject({
			access_token: "b",
		});
	});
});

describe("clearTokens", () => {
	it("removes stored tokens", async () => {
		await store.saveTokens(tokens);
		await store.clearTokens();
		expect(existsSync(tokenPath)).toBe(false);
		await expect(store.loadTokens()).resolves.toBeNull();
	});

	it("does nothing when nothing is stored", async () => {
		await expect(store.clearTokens()).resolves.toBeUndefined();
	});
});
