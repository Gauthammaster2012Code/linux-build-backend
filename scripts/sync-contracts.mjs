import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from "node:fs";
import { resolve, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const client = resolve(root, "../linux-build-frontend/shared");
const write = process.argv.includes("--write");
if (!existsSync(join(client, "README.md"))) throw new Error("Expected sibling linux-build-frontend/shared checkout");
const read = file => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
function compare(file, contents) {
  if (existsSync(file) && read(file) === contents) return;
  console.log((write ? "Updating " : "Drift in ") + relative(client, file));
  if (write) writeFileSync(file, contents);
  else process.exitCode = 1;
}
function sync(src, dest) {
  if (write) mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const from = join(src, entry.name), to = join(dest, entry.name);
    if (entry.isDirectory()) sync(from, to);
    else if (entry.isFile() && /\.(ts|js|json)$/.test(entry.name)) compare(to, read(from));
  }
  if (existsSync(dest)) for (const name of readdirSync(dest)) {
    if (!existsSync(join(src, name))) {
      console.error("Review stale mirror entry " + relative(client, join(dest, name)));
      process.exitCode = 1;
    }
  }
}
for (const [pkg, dir] of [["spec", "src"], ["backend", "convex"]]) {
  const base = join(root, "packages", pkg), target = join(client, pkg);
  sync(join(base, dir), join(target, dir));
  const file = join(target, "package.json");
  const { scripts, devDependencies, ...manifest } = JSON.parse(read(join(base, "package.json")));
  compare(file, JSON.stringify(manifest, null, 2) + "\n");
}
