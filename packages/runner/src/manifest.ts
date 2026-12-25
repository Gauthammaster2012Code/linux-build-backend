import { createHash } from "node:crypto";
import { canonicalJson, PACKAGE_NAME_PATTERN, type OutputType, type ResolvedBuildSpec } from "@linxgen/spec";

export type InstalledPackages = Map<string, string>;

/** Parses `dpkg-query -W -f='${Package}\t${Version}\n'` output. Malformed lines are ignored. */
export function parseDpkgManifest(tsv: string): InstalledPackages {
  const installed: InstalledPackages = new Map();
  for (const line of tsv.split("\n")) {
    const [name, version] = line.split("\t");
    if (!name || version === undefined || !PACKAGE_NAME_PATTERN.test(name)) continue;
    installed.set(name, version.trim().slice(0, 200));
  }
  return installed;
}

export function checkRequestedPackages(requested: readonly string[], installed: InstalledPackages) {
  const packages: { name: string; version: string }[] = [];
  const missing: string[] = [];
  for (const name of requested) {
    const version = installed.get(name);
    if (version === undefined || version === "") missing.push(name);
    else packages.push({ name, version });
  }
  return { present: missing.length === 0, packages, missing };
}

/** Read the final installed package database. Unknown architectures cannot be verified. */
export function parseInventory(tsv: string) {
  const installed: InstalledPackages = new Map();
  const architectures = new Map<string, string>();
  for (const line of tsv.trimEnd().split(/\r?\n/)) {
    const fields = line.split("\t");
    const [name, version, arch] = fields;
    if (fields.length !== 3 || !name || !PACKAGE_NAME_PATTERN.test(name) || !version || !/^[a-zA-Z0-9.+:~-]+$/.test(version) ||
        (arch !== "amd64" && arch !== "all") || installed.has(name)) {
      throw new Error("Invalid, duplicate or incompatible entry in package inventory. Check the builder and architecture.");
    }
    installed.set(name, version);
    architectures.set(name, arch);
  }
  return { installed, architectures };
}

export function releaseDigests(text: string) {
  return text.split(/\r?\n/).filter(Boolean).map((line) => {
    const match = /^([a-f0-9]{64})\s+\*?(?:.*\/)?([^/]+InRelease)$/.exec(line);
    if (!match) throw new Error("Malformed repository release digest");
    return { file: match[2]!, sha256: match[1]! };
  }).sort((a,b) => a.file.localeCompare(b.file));
}

export function parseTimings(text: string) {
  const timings: Record<string, number> = {};
  for (const line of text.split(/\r?\n/)) {
    const [key, raw] = line.split("\t");
    if (key && /^(cacheHit|[a-zA-Z]+Seconds)$/.test(key) && raw && Number.isFinite(Number(raw)) && Number(raw) >= 0) {
      timings[key] = Number(raw);
    }
  }
  return timings;
}

export interface ManifestDocument {
  lockVersion: 1;
  configSha256: string;
  configuration: ResolvedBuildSpec;
  architecture: "amd64";
  repositories: { main: string; security: string; releases: ReturnType<typeof releaseDigests>; toolchainReleases: ReturnType<typeof releaseDigests>; snapshot: null };
  timings: Record<string, number>;
  manifestVersion: 1;
  output: OutputType;
  buildId: string;
  attemptId: string;
  builderRevision: string;
  distro: ResolvedBuildSpec["distro"];
  profile: ResolvedBuildSpec["profile"];
  baseImage: string;
  toolchain: Record<string, string>;
  requestedPackages: { name: string; version: string }[];
  installedPackages: { name: string; version: string; architecture: string }[];
  artifact?: { fileName: string; sizeBytes: number; sha256: string };
}

export function buildManifest(input: Omit<ManifestDocument, "manifestVersion" | "installedPackages" | "configSha256" | "lockVersion" | "architecture"> & { installed: InstalledPackages; architectures: Map<string,string> }): ManifestDocument {
  const { installed, architectures, ...rest } = input;
  return {
    manifestVersion: 1,
    lockVersion: 1,
    architecture: "amd64",
    configSha256: createHash("sha256").update(canonicalJson(input.configuration)).digest("hex"),
    ...rest,
    installedPackages: [...installed.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, version]) => ({ name, version, architecture: architectures.get(name)! })),
  };
}
