import { describe, expect, it } from "vitest";
import { normalizeConfiguration, parseConfiguration, serializeConfiguration } from "../src/configuration";

const spec = {
  schemaVersion: 1, name: "Dev Box", distro: { family: "debian", release: "13" },
  architecture: "x86_64", profile: "xfce", packages: ["curl", "git"], outputs: ["container", "iso"],
};

describe("versioned configuration", () => {
  it("round trips both encodings and keeps inferred fields explicit", () => {
    const result = normalizeConfiguration(spec);
    expect(result.spec).toMatchObject({ hostname: "dev-box", timezone: "UTC", locale: "en_US.UTF-8", outputs: ["iso", "container"] });
    expect(result.inferredDefaults.map(d => d.field)).toEqual(["hostname", "timezone", "locale"]);
    for (const format of ["json", "yaml"] as const) {
      const text = serializeConfiguration(spec, format);
      const imported = parseConfiguration(text, format);
      expect(imported.spec).toEqual(result.spec);
      expect(imported.canonical).toEqual(result.canonical);
      expect(serializeConfiguration(imported.spec, format)).toEqual(text);
      expect(imported.inferredDefaults).toEqual([]);
    }
  });

  it.each([
    { schemaVersion: 2 }, { script: "whoami" }, { repositories: ["custom"] }, { architecture: "arm64" },
    { packages: ["linux-image-amd64"] }, { packages: ["curl;exit"] }, { packages: ["git", "git"] },
    { packages: ["gnome"] }, { distro: { family: "ubuntu", release: "13" } },
  ])("rejects unsupported input %o", patch => {
    expect(() => normalizeConfiguration({ ...spec, ...patch })).toThrow();
  });

  it("rejects ambiguous, executable and unbounded documents", () => {
    const yaml = serializeConfiguration(spec, "yaml");
    for (const input of [yaml + "name: repeat", yaml + "---\n" + yaml, yaml.replace("Dev Box", "&n Dev Box"),
      yaml.replace("Dev Box", "!exec Dev Box"), yaml.replace("Dev Box", "*ref"), " ".repeat(65537)]) {
      expect(() => parseConfiguration(input, "yaml")).toThrow();
    }
    expect(() => parseConfiguration('{"name":"old",' + JSON.stringify(spec).slice(1), "json")).toThrow(/unique/);
    expect(() => parseConfiguration(yaml, "json")).toThrow();
  });
});
