import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Parse a conventional commit title and return the bump type.
 * `!` -> major, `feat` -> minor, every other type -> patch. A title that is
 * not a conventional commit returns "none"; the commit-msg hook rejects those,
 * so they never reach `main`.
 * @param {string} title
 * @returns {"major" | "minor" | "patch" | "none"}
 */
export function parseBumpType(title) {
  const match = title.match(
    /^(feat|fix|perf|test|docs|refactor|build|ci|chore|revert)(\([a-zA-Z0-9 ]+\))?(!)?: /,
  );
  if (!match) return "none";
  if (match[3] === "!") return "major";
  if (match[1] === "feat") return "minor";
  return "patch";
}

/**
 * Compute the next version given a current semver string and a bump type.
 * @param {string} current - e.g. "1.1.0"
 * @param {"major" | "minor" | "patch" | "none"} bump
 * @returns {string}
 */
export function computeNextVersion(current, bump) {
  const [major, minor, patch] = current.split(".").map(Number);
  switch (bump) {
    case "major":
      return `${major + 1}.0.0`;
    case "minor":
      return `${major}.${minor + 1}.0`;
    case "patch":
      return `${major}.${minor}.${patch + 1}`;
    default:
      return current;
  }
}

/**
 * Update the version field in package.json.
 * @param {string} pkgPath
 * @param {string} newVersion
 */
export function updatePackageJson(pkgPath, newVersion) {
  const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
  pkg.version = newVersion;
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf-8");
}

/**
 * The version line: the key, an optional quote, the value, the same quote.
 * Next repos use NEXT_PUBLIC_APP_VERSION, other Node repos APP_VERSION.
 */
const VERSION_LINE = /^((?:NEXT_PUBLIC_)?APP_VERSION)=(["']?)[^"'\s#]*\2/m;

/**
 * Update NEXT_PUBLIC_APP_VERSION (or APP_VERSION) in an env file, if the file
 * exists. Keeps the file's own quoting (`.env.local` uses `"1.1.0"`, the
 * examples use `1.1.0`) and anything after the value, such as an inline
 * comment or a CR.
 * @param {string} envPath
 * @param {string} newVersion
 */
export function updateEnvFile(envPath, newVersion) {
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, "utf-8");
  const updated = content.replace(
    VERSION_LINE,
    (_line, key, quote) => `${key}=${quote}${newVersion}${quote}`,
  );
  writeFileSync(envPath, updated, "utf-8");
}

/**
 * Env files that carry NEXT_PUBLIC_APP_VERSION (or APP_VERSION). Missing ones are skipped.
 * `.env.local`, `docker/environments/production/.env` and `docker/deploy/.env`
 * are gitignored and exist only in the main checkout.
 */
const ENV_FILES = [
  ".env.local",
  ".env.example",
  "docker/environments/production/.env",
  "docker/deploy/.env",
  "docker/deploy/.env.example",
];

/**
 * The git-tracked version files under `root`, the only ones that get staged.
 * `docker/deploy/.env.example` belongs to the server bundle, so it is required
 * only in a repo that has `docker/deploy/`.
 * @param {string} root
 * @returns {string[]}
 */
export function trackedVersionFiles(root) {
  const files = ["package.json", ".env.example"];
  if (existsSync(resolve(root, "docker/deploy"))) files.push("docker/deploy/.env.example");
  return files;
}

/**
 * Throw, listing one problem per line, when a tracked version file under
 * `root` is missing or has no NEXT_PUBLIC_APP_VERSION (or APP_VERSION) line.
 * @param {string} root
 */
export function assertTrackedVersionFiles(root) {
  const problems = [];
  for (const rel of trackedVersionFiles(root)) {
    const path = resolve(root, rel);
    if (!existsSync(path)) {
      problems.push(`${rel} missing, version not bumped`);
    } else if (rel !== "package.json" && !VERSION_LINE.test(readFileSync(path, "utf-8"))) {
      problems.push(
        `${rel} has no NEXT_PUBLIC_APP_VERSION or APP_VERSION line, version not bumped`,
      );
    }
  }
  if (problems.length > 0) throw new Error(problems.join("\n"));
}

/**
 * Write the new version to package.json and every env file under `root`.
 * A missing or version-less tracked file throws before anything is written.
 * @param {string} root
 * @param {string} newVersion
 * @returns {string[]} the tracked files to stage
 */
export function updateVersionFiles(root, newVersion) {
  assertTrackedVersionFiles(root);
  updatePackageJson(resolve(root, "package.json"), newVersion);
  for (const rel of ENV_FILES) {
    updateEnvFile(resolve(root, rel), newVersion);
  }
  return trackedVersionFiles(root);
}

// Main (only runs when executed directly)

function main() {
  const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: ROOT,
    encoding: "utf-8",
  }).trim();
  if (branch !== "main") {
    process.exit(0);
  }

  const msgFile = process.argv[2];
  if (!msgFile) {
    console.error("Usage: node scripts/bump-version.mjs <file-containing-the-commit-title>");
    process.exit(1);
  }

  const title = readFileSync(msgFile, "utf-8").split("\n")[0].trim();
  const bump = parseBumpType(title);
  if (bump === "none") {
    process.exit(0);
  }

  try {
    assertTrackedVersionFiles(ROOT);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  const currentVersion = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf-8")).version;
  const newVersion = computeNextVersion(currentVersion, bump);

  const staged = updateVersionFiles(ROOT, newVersion);
  execFileSync("git", ["add", "--", ...staged], { cwd: ROOT });

  console.log(`Version bumped: ${currentVersion} -> ${newVersion} (${bump})`);
}

/**
 * Whether this module is the script node was started with. Node reports the
 * module by its real path, while argv[1] may go through a symlink
 * (macOS /var -> /private/var), so both sides are resolved.
 * @returns {boolean}
 */
function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  main();
}
