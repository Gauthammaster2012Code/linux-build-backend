/** Unconnected qualification harness. No OIDC, AI, storage or deployment credentials. */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveSpecDefaults } from "@linxgen/spec";
import { readToolchainLock } from "./config";
import { checkRequestedPackages, parseInventory } from "./manifest";
import { sha256File } from "./upload";
import { renderWorkspace, writeWorkspace } from "./workspace";

async function main() {
  const [family, profile, output, mode] = process.argv.slice(2);
  if ((family !== "debian" && family !== "ubuntu") || (profile !== "minimal" && profile !== "xfce") ||
      (output !== "iso" && output !== "container") || !["render", "verify"].includes(mode ?? "")) {
    throw new Error("Expected debian|ubuntu minimal|xfce iso|container render|verify");
  }
  const spec = resolveSpecDefaults({
    name: "Qualification", schemaVersion: 1, architecture: "x86_64", profile, outputs: [output], packages: ["curl"],
    distro: family === "debian" ? { family, release: "13" } : { family, release: "24.04" },
  });
  const builder = resolve("builder");
  const work = join(mkdtempSync(join(tmpdir(), "linxgen-qualify-")), "work");
  const id = randomUUID().replaceAll("-", "");
  writeWorkspace(work, renderWorkspace(spec, { attemptId: id, buildId: id }, readToolchainLock(builder)));
  console.log({ family, profile, output, work });
  if (mode === "render") return;
  if (process.platform !== "linux" || process.env.RUNNER_ENVIRONMENT !== "github-hosted") {
    throw new Error("Use a disposable GitHub-hosted Linux runner for privileged qualification");
  }
  const run = (script: string, ...args: string[]) => execFileSync("sudo", ["-n", "bash", join(builder, script), ...args], { stdio: "inherit" });
  if (output === "iso") run("host-setup.sh");
  const start = Date.now();
  run(output === "iso" ? "build-iso.sh" : "container/build.sh", work);
  const built = Date.now();
  const out = join(work, "out");
  const { installed } = parseInventory(readFileSync(join(out, output + "-packages.tsv"), "utf8"));
  if (!checkRequestedPackages(spec.packages, installed).present) throw new Error("Requested packages missing");
  const file = join(out, output === "iso" ? "linxgen.iso" : "container.tar.gz");
  if (!statSync(file).size) throw new Error("Empty artifact");
  if (output === "iso") {
    for (const mode of ["bios", "uefi"]) {
      execFileSync("bash", [join(builder, "verify/iso-boot.sh"), file, mode, profile, "900", join(out, mode + ".log")], { stdio: "inherit" });
    }
  } else run("verify/container-smoke.sh", work);
  console.log({ buildMs: built - start, verifyMs: Date.now() - built, installed: installed.size, bytes: statSync(file).size, sha256: await sha256File(file) });
}
void main();
