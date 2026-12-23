import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";

const root = process.cwd();
const skippedDirectories = new Set([
  ".git", "node_modules", "dist", "axolotl-results", "coverage", ".tmp", "temp",
  "playwright-report", "test-results", "engines", "downloaded-engines"
]);
const textExtensions = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs", ".json", ".md", ".html", ".css", ".yml", ".yaml", ".disabled", ".txt"]);
const files = [];

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && skippedDirectories.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.isFile()) files.push(path);
  }
}

walk(root);
const failures = [];
const forbiddenFile = /(^|\/)(AGENTS\.md|CLAUDE\.md|\.cursorrules|copilot-instructions\.md)$/i;
const privateKey = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|AKIA[0-9A-Z]{16}/;
const lockfiles = files.filter((file) => /(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(file));
if (lockfiles.length !== 1 || !lockfiles[0]?.endsWith("package-lock.json")) {
  failures.push("Expected exactly one package-lock.json and no other lockfile");
}

for (const file of files) {
  const name = relative(root, file).split("\\").join("/");
  if (forbiddenFile.test(name)) failures.push(`${name}: agent or AI-specific files are not allowed`);
  if (/(^|\/)\.env$/.test(name)) failures.push(`${name}: local environment files are not allowed`);
  if (!textExtensions.has(extname(file))) continue;
  const content = readFileSync(file, "utf8");
  if (privateKey.test(content)) failures.push(`${name}: possible private key or credential`);
  if (name.startsWith("public/licenses/")) continue;
  const dash = content.match(/[\u2013\u2014]/);
  if (dash?.index !== undefined) {
    const line = content.slice(0, dash.index).split("\n").length;
    failures.push(`${name}:${line}: Unicode dashes are not allowed`);
  }
  if (name === "scripts/lint.mjs") continue;
  if (/@materialwebunofficial\/md3e-web/i.test(content)) failures.push(`${name}: banned M3E package reference`);
  if (/<md-[a-z][^>]*>/i.test(content)) failures.push(`${name}: banned md-* component`);
  if (/generated\s+by|co-authored-by/i.test(content)) failures.push(`${name}: attribution notice is not allowed`);
}

const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
for (const group of ["dependencies", "devDependencies"]) {
  for (const [name, version] of Object.entries(packageJson[group] ?? {})) {
    if (typeof version !== "string" || /^[~^]/.test(version)) failures.push(`package.json: ${name} must be pinned`);
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exitCode = 1;
} else {
  console.log(`Lint passed for ${files.length} files`);
}
