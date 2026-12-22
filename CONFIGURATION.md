# LinxGen configuration and revisions

Use a configuration to review the operating system before spending runner time. The file describes supported settings. It cannot contain shell commands, provisioning hooks, credentials, custom repositories or arbitrary files. Build manifests record what a particular runner actually installed.

## Example linxgen.yaml

```yaml
schemaVersion: 1
name: developer-workstation
distro:
  family: debian
  release: "13"
architecture: x86_64
profile: xfce
packages:
  - git
  - curl
  - python3
  - vim
  - firefox-esr
hostname: developer-workstation
timezone: Asia/Kolkata
locale: en_US.UTF-8
outputs:
  - iso
  - container
```

The wire format uses the same v1 fields as the existing build spec. Quote the release so YAML preserves its string type. Use `ubuntu` with `"24.04"` for Ubuntu. Keep `architecture` set to `x86_64`, called amd64 in package metadata. Profiles are `minimal` and `xfce`. Select one or both outputs. Containers can include XFCE packages without launching a display manager.

All fields are required except hostname, timezone and locale. The resolver derives a lowercase hostname from the name and defaults to UTC and en_US.UTF-8. The builder checks timezone and locale availability in the target system. Use an empty array for no extra packages. The package policy allows up to 150 unique Debian-style package names and reserves the kernel, bootloader and live-system tooling for the builder. Archive checks run separately from file validation.

## Validation and identity

`packages/spec/src/configuration.ts` accepts an explicit `yaml` or `json` format and limits input to 65,536 JavaScript string units. It rejects duplicate keys, unknown fields, multiple documents, aliases, anchors, tags and excessive nesting. The shared schema enforces the remaining limits. Review inferred values before saving because export makes defaults explicit.

`migrateConfiguration` recognizes v1 including legacy unresolved v1 inputs. No earlier public schema exists. Unknown and absent versions fail closed. For future versions, add a tested conversion at this entry point and append a new revision, preserving old inputs and hashes.

Canonical JSON sorts object keys recursively, resolves defaults and orders outputs as ISO then container. Package order remains significant for compatibility. The configuration hash is the lowercase SHA-256 of the UTF-8 canonical JSON. Whitespace, JSON key order and YAML comments do not affect identity. YAML export uses the normalized field order. Comments and original formatting are discarded.

## Calling Convex

All public operations require active membership and operate on the member's own projects. The examples assume an authenticated client, the generated `api` and a string named `text` containing the YAML above.

```ts
const input = { text, format: "yaml" as const }
const preview = await client.query(api.projects.validate, input)
console.log(preview.specHash, preview.inferredDefaults)
const first = await client.mutation(api.projects.save, input)
const second = await client.mutation(api.projects.save, {
  ...input,
  text: text.replace("Asia/Kolkata", "UTC"),
  projectId: first.projectId,
  expectedRevision: first.revision,
})
const changes = await client.query(api.projects.compare, {
  before: first.revisionId, after: second.revisionId,
})
const restored = await client.mutation(api.projects.copyRevision, {
  revisionId: first.revisionId, mode: "restore", expectedRevision: second.revision,
})
const exported = await client.query(api.projects.exportConfig, {
  revisionId: restored.revisionId, format: "json",
})
const request = { revisionId: restored.revisionId, clientRequestId: crypto.randomUUID() }
const { buildId } = await client.action(api.projects.start, request)
```

- Use `projects.list` with `paginationOpts: { numItems: 20, cursor: null }` and `projects.history` with the same options plus `projectId`. Pass the continuation cursor for later pages. Newest revisions appear first.
- Save appends a revision. Supply the latest revision number as `expectedRevision` to prevent concurrent edits from overwriting intent. On `REVISION_CONFLICT`, reload history, compare and reconcile before saving.
- Restore appends a copy to the original project. Fork creates a new project at revision 1. Both retain the source revision ID and archive evidence. A fresh manual edit has no recorded package versions.
- Start accepts any owned revision. Retry the same argument object after an uncertain response. Use a new ID for changed inputs or a deliberate new build. The enqueue mutation rechecks ownership, replay and quota after network access. No AI credit is charged. Each artifact links through its build to the immutable revision.

## AI review

Submit `generation.submit` with a prompt, a new `clientRequestId` and `reviewOnly: true`. Subscribe to `builds.get({ buildId })`. Once the status is `ready_for_review`, inspect the spec and inferred defaults, then use `revisionId` to export or start it. To edit, save the modified document into the same project and start the new revision. The review ends without acquiring a runner. Omitting the flag keeps automatic build behavior.

## Rebuild limits

A configuration rebuild resolves the saved choices against current repositories. Archive mode checks explicit package availability before enqueue. Runner-only mode delegates availability to the worker. Missing names produce `PACKAGES_MISSING`, while a failed archive request produces `ARCHIVE_UNAVAILABLE`.

For an AI revision with recorded package versions, set `checkRecordedVersions: true` on `projects.start`. This forces a fresh archive query even in runner-only mode. Missing evidence produces `VERSIONS_UNRECORDED`. A different archive candidate produces `DEPENDENCY_DRIFT` with the expected name and version. These failures do not enqueue work. Inspect the difference before choosing a fresh configuration rebuild.

The guard compares candidates for explicitly requested packages at submission time. Archives may change before installation, and transitive dependencies, base images and toolchains are outside this comparison. The guard neither pins APT nor reconstructs a historical mirror. Keep the output manifest and artifact if exact historical bytes matter. No byte-identical rebuild guarantee is made.

## Tests

Run `pnpm --filter @linxgen/spec test` and `pnpm --filter @linxgen/backend test`. The revision integration suite exercises Convex functions in a local test harness. Archive responses in that suite are fixtures. It does not establish live repository availability.
