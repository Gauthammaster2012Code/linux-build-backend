#!/usr/bin/env node
// Node 24 loads the same erasable TypeScript schema as the builder.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { canonicalJson, packageNameSchema, resolvedBuildSpecSchema } from "../packages/spec/src/spec.ts";

function requireCheck(ok, message) {
  if (!ok) throw new Error(message);
}

async function loadLock(path) {
  const lock = JSON.parse(await readFile(path, "utf8"));
  requireCheck(lock?.manifestVersion === 1 && lock.lockVersion === 1, "Expected a version 1 build lock. Legacy manifests lack required evidence.");
  const config = resolvedBuildSpecSchema.safeParse(lock.configuration);
  requireCheck(config.success && lock.architecture === "amd64" && config.data.outputs.includes(lock.output), "Invalid configuration or output.");
  const digest = createHash("sha256").update(canonicalJson(config.data)).digest("hex");
  requireCheck(lock.configSha256 === digest, "Configuration SHA-256 mismatch.");
  requireCheck(/@sha256:[0-9a-f]{64}$/.test(lock.baseImage), "Missing pinned base digest.");
  requireCheck(Number.isSafeInteger(lock.artifact?.sizeBytes) && lock.artifact.sizeBytes > 0 &&
    /^[0-9a-f]{64}$/.test(lock.artifact.sha256), "Missing image size or SHA-256.");
  requireCheck(Array.isArray(lock.installedPackages) && lock.installedPackages.length, "Missing installed inventory.");
  const packages = new Map();
  for (const {name, version, architecture} of lock.installedPackages) {
    requireCheck(packageNameSchema.safeParse(name).success && !packages.has(name) &&
      typeof version === "string" && /^[a-zA-Z0-9.+:~-]+$/.test(version) &&
      ["all", "amd64"].includes(architecture), "Malformed or duplicate package record.");
    packages.set(name, version + ":" + architecture);
  }
  for (const name of config.data.packages) requireCheck(packages.has(name), "Missing requested package " + name);
  return { lock, packages };
}

async function main([manifest, image, history, ...extra]) {
  requireCheck(manifest && image && !extra.length, "Usage: node scripts/verify-lock.mjs MANIFEST IMAGE [HISTORICAL_MANIFEST]");
  const {lock, packages} = await loadLock(manifest);
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(image)) {
    hash.update(chunk);
    size += chunk.length;
  }
  requireCheck(size === lock.artifact.sizeBytes, "Artifact size mismatch.");
  requireCheck(hash.digest("hex") === lock.artifact.sha256, "Artifact SHA-256 mismatch.");
  console.log("Configuration and artifact match the supplied lock.");
  if (!history) return;
  const old = await loadLock(history);
  requireCheck(old.lock.configSha256 === lock.configSha256 && old.lock.output === lock.output, "Different configuration or output.");
  requireCheck(old.lock.baseImage === lock.baseImage, "Historical base digest was not reproduced.");
  for (const [name, version] of old.packages) {
    requireCheck(packages.get(name) === version, "Historical dependency not reproduced: " + name + "=" + version +
      ". Use the matching repository snapshot or review the changed dependency.");
  }
  requireCheck(packages.size === old.packages.size, "Rebuild contains additional packages.");
  console.log("Pinned base and installed package versions and architectures match.");
  for (const key of ["repositories", "toolchain", "builderRevision"]) {
    if (canonicalJson(lock[key]) !== canonicalJson(old.lock[key])) console.warn("Changed provenance: " + key);
  }
  console.log(lock.artifact.sha256 === old.lock.artifact.sha256 ? "Artifact digest matches historical digest." : "Artifact bytes differ.");
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
