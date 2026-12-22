import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { buildManifest } from "../src/manifest";
import { LOCK, SPEC } from "./fixtures";

it("checks the emitted lock offline and rejects dependency drift and same-size corruption", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "linxgen-lock-"));
  try {
    const image = path.join(dir, "image.bin");
    const current = path.join(dir, "current.json");
    const previous = path.join(dir, "old.json");
    const cli = fileURLToPath(new URL("../../../scripts/verify-lock.mjs", import.meta.url));
    const run = () => spawnSync(process.execPath, [cli, current, image, previous], { encoding: "utf8" });
    const lock = buildManifest({
      configuration: SPEC, output: "container", buildId: "b1", attemptId: "a1", builderRevision: "a".repeat(40),
      distro: SPEC.distro, profile: SPEC.profile, baseImage: LOCK.images["ubuntu-24.04"]!, toolchain: {},
      requestedPackages: SPEC.packages.map((name) => ({ name, version: "1" })),
      installed: new Map(SPEC.packages.map((name) => [name, "1"])),
      architectures: new Map(SPEC.packages.map((name) => [name, "amd64"])),
      repositories: { main: LOCK.mirrors.ubuntu, security: LOCK.mirrors.ubuntuSecurity, releases: [], toolchainReleases: [], snapshot: null },
      timings: {}, artifact: { fileName: "image.bin", sizeBytes: 3, sha256: createHash("sha256").update("abc").digest("hex") },
    });
    writeFileSync(image, "abc");
    writeFileSync(current, JSON.stringify(lock));
    writeFileSync(previous, JSON.stringify(lock));
    expect(run().status).toBe(0);
    lock.installedPackages[0]!.version = "2";
    writeFileSync(previous, JSON.stringify(lock));
    expect(run()).toMatchObject({ status: 1, stderr: expect.stringContaining("Historical dependency") });
    writeFileSync(image, "xyz");
    expect(run()).toMatchObject({ status: 1, stderr: expect.stringContaining("Artifact SHA-256 mismatch") });
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}, 15000);
