import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  computeNextVersion,
  parseBumpType,
  updateEnvFile,
  updateVersionFiles,
} from "./bump-version.mjs";

describe("parseBumpType", () => {
  it.each([
    ["feat: Add thing", "minor"],
    ["feat(scope): Add thing", "minor"],
    ["feat!: Add thing", "major"],
    ["feat(scope)!: Add thing", "major"],
    ["fix!: Change thing", "major"],
    ["chore!: Change thing", "major"],
    ["fix: Fix thing", "patch"],
    ["perf: Speed thing up", "patch"],
    ["test: Add tests", "patch"],
    ["docs: Update docs", "patch"],
    ["refactor: Tidy up", "patch"],
    ["build: Bump deps", "patch"],
    ["ci: Fix pipeline", "patch"],
    ["chore: Housekeeping", "patch"],
    ["revert: Undo thing", "patch"],
    ["chore(show archive 2): Tidy up", "patch"],
  ])("%s -> %s", (title, bump) => {
    expect(parseBumpType(title)).toBe(bump);
  });

  it.each(["Update stuff", "WIP", "feat missing colon", "", "feature: wrong type"])(
    "returns none for the non-conventional title %j",
    (title) => {
      expect(parseBumpType(title)).toBe("none");
    },
  );
});

describe("computeNextVersion", () => {
  it("bumps major", () => {
    expect(computeNextVersion("1.1.0", "major")).toBe("2.0.0");
  });

  it("bumps minor", () => {
    expect(computeNextVersion("1.1.0", "minor")).toBe("1.2.0");
  });

  it("bumps patch", () => {
    expect(computeNextVersion("1.1.0", "patch")).toBe("1.1.1");
  });
});

describe("updateEnvFile", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "bump-env-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it.each([
    ['NEXT_PUBLIC_APP_VERSION="1.1.0"', 'NEXT_PUBLIC_APP_VERSION="1.2.0"'],
    ["NEXT_PUBLIC_APP_VERSION='1.1.0'", "NEXT_PUBLIC_APP_VERSION='1.2.0'"],
    ["NEXT_PUBLIC_APP_VERSION=1.1.0", "NEXT_PUBLIC_APP_VERSION=1.2.0"],
  ])("keeps the file's quoting style: %s", (before, after) => {
    const file = join(root, ".env");
    writeFileSync(file, `A=1\n${before}\nB=2\n`);
    updateEnvFile(file, "1.2.0");
    expect(readFileSync(file, "utf8")).toBe(`A=1\n${after}\nB=2\n`);
  });

  it.each([
    [
      "NEXT_PUBLIC_APP_VERSION=1.1.0 # managed by bump-version",
      "NEXT_PUBLIC_APP_VERSION=1.2.0 # managed by bump-version",
    ],
    ['NEXT_PUBLIC_APP_VERSION="1.1.0"\r', 'NEXT_PUBLIC_APP_VERSION="1.2.0"\r'],
  ])("keeps a trailing comment or CRLF: %j", (before, after) => {
    const file = join(root, ".env");
    writeFileSync(file, `${before}\n`);
    updateEnvFile(file, "1.2.0");
    expect(readFileSync(file, "utf8")).toBe(`${after}\n`);
  });

  it("does not touch a commented-out or prefixed key", () => {
    const body = "# NEXT_PUBLIC_APP_VERSION=0.0.1\nX_NEXT_PUBLIC_APP_VERSION=0.0.1\n";
    const file = join(root, ".env");
    writeFileSync(file, body);
    updateEnvFile(file, "1.2.0");
    expect(readFileSync(file, "utf8")).toBe(body);
  });

  it.each([
    ['APP_VERSION="1.1.0"', 'APP_VERSION="1.2.0"'],
    ["APP_VERSION='1.1.0'", "APP_VERSION='1.2.0'"],
    ["APP_VERSION=1.1.0", "APP_VERSION=1.2.0"],
  ])("rewrites APP_VERSION in a non-Next repo, keeping the quoting: %s", (before, after) => {
    const file = join(root, ".env");
    writeFileSync(file, `A=1\n${before}\nB=2\n`);
    updateEnvFile(file, "1.2.0");
    expect(readFileSync(file, "utf8")).toBe(`A=1\n${after}\nB=2\n`);
  });

  it("skips a file that does not exist", () => {
    expect(() => updateEnvFile(join(root, "missing.env"), "1.2.0")).not.toThrow();
  });
});

describe("updateVersionFiles", () => {
  const QUOTED_ENV_FILES = [
    ".env.local",
    "docker/environments/production/.env",
    "docker/deploy/.env",
  ];
  const PLAIN_ENV_FILES = [".env.example", "docker/deploy/.env.example"];
  const quoted = (version: string): string => `A=1\nNEXT_PUBLIC_APP_VERSION="${version}"\nB=2\n`;
  const plain = (version: string): string => `A=1\nNEXT_PUBLIC_APP_VERSION=${version}\nB=2\n`;
  let root: string;

  const write = (rel: string, body: string): void => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  };
  const read = (rel: string): string => readFileSync(join(root, rel), "utf8");

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "bump-version-"));
    write("package.json", `${JSON.stringify({ name: "x", version: "1.1.0" }, null, 2)}\n`);
    for (const rel of QUOTED_ENV_FILES) write(rel, quoted("1.1.0"));
    for (const rel of PLAIN_ENV_FILES) write(rel, plain("1.1.0"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("feat: moves all six places from 1.1.0 to 1.2.0", () => {
    updateVersionFiles(root, computeNextVersion("1.1.0", parseBumpType("feat: Add thing")));
    expect(JSON.parse(read("package.json")).version).toBe("1.2.0");
    for (const rel of QUOTED_ENV_FILES) expect(read(rel)).toBe(quoted("1.2.0"));
    for (const rel of PLAIN_ENV_FILES) expect(read(rel)).toBe(plain("1.2.0"));
  });

  it("fix: moves all six places from 1.1.0 to 1.1.1", () => {
    updateVersionFiles(root, computeNextVersion("1.1.0", parseBumpType("fix: Fix thing")));
    expect(JSON.parse(read("package.json")).version).toBe("1.1.1");
    for (const rel of QUOTED_ENV_FILES) expect(read(rel)).toBe(quoted("1.1.1"));
    for (const rel of PLAIN_ENV_FILES) expect(read(rel)).toBe(plain("1.1.1"));
  });

  it("returns only the three git-tracked files to stage", () => {
    expect(updateVersionFiles(root, "1.2.0")).toEqual([
      "package.json",
      ".env.example",
      "docker/deploy/.env.example",
    ]);
  });

  it("skips env files that do not exist (gitignored ones outside main)", () => {
    rmSync(join(root, ".env.local"));
    rmSync(join(root, "docker"), { recursive: true });
    expect(() => updateVersionFiles(root, "1.2.0")).not.toThrow();
    expect(read(".env.example")).toBe(plain("1.2.0"));
  });
});

describe("tracked version files", () => {
  const TRACKED_ENV_FILES = [".env.example", "docker/deploy/.env.example"];
  const ALL_FILES = [
    "package.json",
    ".env.local",
    ".env.example",
    "docker/environments/production/.env",
    "docker/deploy/.env",
    "docker/deploy/.env.example",
  ];
  let root: string;

  const write = (rel: string, body: string): void => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  };
  const snapshot = (): Record<string, string> =>
    Object.fromEntries(
      ALL_FILES.filter((rel) => existsSync(join(root, rel))).map((rel) => [
        rel,
        readFileSync(join(root, rel), "utf8"),
      ]),
    );

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "bump-tracked-"));
    write("package.json", `${JSON.stringify({ name: "x", version: "1.1.0" }, null, 2)}\n`);
    for (const rel of ALL_FILES.slice(1)) write(rel, "NEXT_PUBLIC_APP_VERSION=1.1.0\n");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it.each(["package.json", ...TRACKED_ENV_FILES])(
    "fails and changes nothing when the tracked %s is missing",
    (rel) => {
      rmSync(join(root, rel));
      const before = snapshot();
      expect(() => updateVersionFiles(root, "1.2.0")).toThrow(`${rel} missing, version not bumped`);
      expect(snapshot()).toEqual(before);
    },
  );

  it.each(TRACKED_ENV_FILES)(
    "fails and changes nothing when the tracked %s has no NEXT_PUBLIC_APP_VERSION line",
    (rel) => {
      write(rel, "A=1\n");
      const before = snapshot();
      expect(() => updateVersionFiles(root, "1.2.0")).toThrow(
        `${rel} has no NEXT_PUBLIC_APP_VERSION or APP_VERSION line, version not bumped`,
      );
      expect(snapshot()).toEqual(before);
    },
  );

  it("accepts tracked files that carry APP_VERSION (non-Next repo)", () => {
    for (const rel of ALL_FILES.slice(1)) write(rel, "APP_VERSION=1.1.0\n");
    expect(updateVersionFiles(root, "1.2.0")).toEqual([
      "package.json",
      ".env.example",
      "docker/deploy/.env.example",
    ]);
    for (const rel of ALL_FILES.slice(1)) {
      expect(readFileSync(join(root, rel), "utf8")).toBe("APP_VERSION=1.2.0\n");
    }
  });

  it("lists every missing tracked file in one message", () => {
    rmSync(join(root, ".env.example"));
    rmSync(join(root, "docker/deploy/.env.example"));
    expect(() => updateVersionFiles(root, "1.2.0")).toThrow(
      ".env.example missing, version not bumped\ndocker/deploy/.env.example missing, version not bumped",
    );
  });

  it("does not require docker/deploy/.env.example when the repo has no docker/deploy/", () => {
    rmSync(join(root, "docker"), { recursive: true });
    expect(updateVersionFiles(root, "1.2.0")).toEqual(["package.json", ".env.example"]);
    expect(readFileSync(join(root, ".env.example"), "utf8")).toBe(
      "NEXT_PUBLIC_APP_VERSION=1.2.0\n",
    );
  });

  it("still skips the missing gitignored files", () => {
    for (const rel of [".env.local", "docker/environments/production/.env", "docker/deploy/.env"]) {
      rmSync(join(root, rel));
    }
    expect(updateVersionFiles(root, "1.2.0")).toEqual([
      "package.json",
      ".env.example",
      "docker/deploy/.env.example",
    ]);
  });
});

describe("running the script", () => {
  // No global or system git config: a signing key or hooks there must not change the result.
  const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const SCRIPT = fileURLToPath(new URL("./bump-version.mjs", import.meta.url));
  let root: string;

  const git = (...args: string[]): string =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", env: GIT_ENV });
  const commit = (message: string): string =>
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "-m", message);
  const write = (rel: string, body: string): void => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  };
  const run = (title: string) => {
    write("msg.txt", `${title}\n`);
    return spawnSync(
      process.execPath,
      [join(root, "scripts/bump-version.mjs"), join(root, "msg.txt")],
      { cwd: root, encoding: "utf8", env: GIT_ENV },
    );
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "bump-run-"));
    write("scripts/bump-version.mjs", readFileSync(SCRIPT, "utf8"));
    write("package.json", `${JSON.stringify({ name: "x", version: "1.1.0" }, null, 2)}\n`);
    write(".env.example", "NEXT_PUBLIC_APP_VERSION=1.1.0\n");
    write("docker/deploy/.env.example", "NEXT_PUBLIC_APP_VERSION=1.1.0\n");
    write(".gitignore", "msg.txt\n");
    git("init", "--quiet", "--initial-branch=main");
    git("add", "--all");
    commit("chore: Init");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("bumps and stages the tracked files on main", () => {
    const result = run("feat: Add thing");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Version bumped: 1.1.0 -> 1.2.0 (minor)");
    expect(git("diff", "--cached", "--name-only").trim().split("\n").sort()).toEqual([
      ".env.example",
      "docker/deploy/.env.example",
      "package.json",
    ]);
  });

  it("exits 1 with a plain message and stages nothing when a tracked file is missing", () => {
    git("rm", "--quiet", "docker/deploy/.env.example");
    commit("chore: Drop");
    mkdirSync(join(root, "docker/deploy"), { recursive: true });
    write("docker/deploy/.env", "NEXT_PUBLIC_APP_VERSION=1.1.0\n");
    const result = run("feat: Add thing");
    expect(result.status).toBe(1);
    expect(result.stderr.trim()).toBe("docker/deploy/.env.example missing, version not bumped");
    expect(git("diff", "--cached", "--name-only")).toBe("");
    expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version).toBe("1.1.0");
  });
});
