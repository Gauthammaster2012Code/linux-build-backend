import { isAlias, isNode, isPair, isScalar, parseDocument, stringify, visit } from "yaml";
import { buildSpecSchema, canonicalJson, resolveSpecDefaults, SPEC_SCHEMA_VERSION } from "./spec";
import { findPackagePolicyViolations } from "./capabilities";
import { withResolvedDefaults } from "./ai";

export type ConfigurationFormat = "yaml" | "json";
const MAX_DOCUMENT_LENGTH = 64 * 1024;

/** v1 is also the existing stored spec shape. Do not guess missing versions or rewrite historical revisions. */
export function migrateConfiguration(raw: unknown) {
  if (!raw || typeof raw !== "object" || !("schemaVersion" in raw) || raw.schemaVersion !== SPEC_SCHEMA_VERSION) {
    throw new Error("schemaVersion: expected 1. Convert unknown formats before importing.");
  }
  const parsed = buildSpecSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.slice(0, 5).map(i => (i.path.join(".") || "configuration") + ": " + i.message).join("; "));
  }
  const issues = findPackagePolicyViolations(parsed.data.packages);
  if (issues.length) throw new Error(issues.slice(0, 5).map(i => "packages." + i.packageName + ": " + i.reason).join("; "));
  return parsed.data;
}

export function normalizeConfiguration(raw: unknown) {
  const input = migrateConfiguration(raw);
  const spec = resolveSpecDefaults(input);
  return { spec, inferredDefaults: withResolvedDefaults([], input, spec), canonical: canonicalJson(spec) };
}

export function parseConfiguration(text: string, format: ConfigurationFormat) {
  if (text.length > MAX_DOCUMENT_LENGTH) throw new Error("Configuration exceeds 65536 characters.");
  let raw: unknown;
  try {
    // Check strict JSON syntax first. Its native parser silently overwrites duplicate keys,
    // so inspect the document tree for both formats before accepting the result.
    if (format === "json") raw = JSON.parse(text);
    const doc = parseDocument(text, { version: "1.2", schema: "core", prettyErrors: false, resolveKnownTags: false });
    const issue = doc.errors[0] ?? doc.warnings[0];
    if (issue) throw new Error(issue.message);
    visit(doc, (_key, node, path) => {
      if (path.length > 8) throw new Error("Excessive nesting.");
      if (isAlias(node) || (isNode(node) && (node.tag || node.anchor))) throw new Error("Tags, anchors and aliases are disabled.");
      if (isPair(node) && (!isScalar(node.key) || typeof node.key.value !== "string")) throw new Error("Keys must be strings.");
    });
    if (format === "yaml") raw = doc.toJS({ maxAliasCount: 0 });
  } catch (error) {
    throw new Error("Invalid " + format.toUpperCase() + ": " + (error instanceof Error ? error.message : "Cannot read document."));
  }
  return normalizeConfiguration(raw);
}

export function serializeConfiguration(raw: unknown, format: ConfigurationFormat) {
  const { spec, canonical } = normalizeConfiguration(raw);
  return format === "json" ? canonical : stringify(spec, { lineWidth: 0 });
}
