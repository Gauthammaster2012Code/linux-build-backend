# LinxGen v3 implementation status

**Local engineering candidate. Production qualification remains open.** No deployment, paid resources or production changes were made.

## Implemented

- [Pipeline and audit](BACKEND_AUDIT.md) cover idempotent requests, bounded scheduling and recovery, cancellation handling, package checks, worker evidence, retention, log filtering and telemetry.
- [Editable configuration](CONFIGURATION.md) includes strict JSON and YAML, shared defaults, review-only AI requests, project ownership, immutable revisions, comparison, fork, restore, export and revision-based builds. The automatic workflow remains available. These are API capabilities. The frontend changes cover contract compatibility and request identity only.
- [Worker verification](BUILD_PIPELINE.md) includes independent image inspection, SHA-256 upload readback, gated downloads and a per-output lock manifest. Historical builds retain their old records. Live archive drift can prevent reconstructing historical dependencies. No snapshot service or exact binary reproduction is claimed.
- [Private container cache](CACHING.md) reuses an exact dependency layer on a trusted single-tenant daemon. The [benchmark](BENCHMARKS.md) justifies reuse for repeats and final configuration edits. Package edits still rebuild the dependency layer. Hosted jobs have no persistent cache. Prebuilt desktops, a distributed pool and a repository merger were deferred for lack of evidence. See [architecture](ARCHITECTURE.md).

## Local evidence

| Check | Result |
|---|---|
| Convex backend | 141 automated tests passed, including concurrent admission, cancellation, cleanup, revision ownership, historical compatibility and checksum gates |
| Runner and spec | 61 runner and 62 spec tests passed, including lock comparison, inventory validation and configuration round trips |
| Build tooling | TypeScript checks, runner bundle and syntax check, Bash syntax and ShellCheck 0.9.0 passed |
| Frontend | 13 tests, lint, TypeScript, contract mirror check and Next.js production compilation passed with local Convex addresses |
| Isolated Convex backend | Real sign-up and invite redemption, configuration save, YAML export and validation, edit, comparison and restore to revision 3 passed locally |
| Linux | All eight APT simulations passed. Two of eight artifacts passed local runtime verification. See [test matrix](TEST_MATRIX.md) for untested combinations |
| Negative cases | Missing package prevented archive creation. Truncated archive and changed inventory were rejected. Changed signed indexes prevented reuse |

Two initial backend tests exceeded the default five-second timeout while other builds ran. The suites passed serially with unchanged assertions and timeouts. The first cache trial encountered a repository change. A subsequent paired run completed with matching signed metadata. A local application build does not qualify a hosted deployment.

## Before any production rollout

1. Authorize and run the manual qualification matrix on disposable amd64 Linux workers with enough free disk for XFCE, privileged Docker for ISO creation, and QEMU with SeaBIOS and OVMF. Confirm both firmware modes and desktop markers. Review timings and resource limits.
2. Exercise staging with a separate Convex deployment, test member and AI provider, GitHub App dispatch and OIDC configuration, and private B2 storage. Verify automatic and reviewed requests, worker loss, duplicate delivery, mid-upload cancellation, retention, deletion retries, storage limits and signed downloads. Test the optional GitHub save flow separately. Keep credentials in the deployment secret store.
3. Measure multiple cold and repeat samples including ISO compression, storage transfer and readback. Check peak disk, egress and cleanup under concurrency. Set a private cache budget and retirement procedure before enabling persistent workers.
4. Drain old workers and prevent new dispatch while promoting a matched backend, runner revision allowlist and compatible frontend contracts. Older workers lack the new finish evidence. Resume with a small canary and check telemetry, downloads and expiration. Roll back as a matched set after draining attempts. Keep historical revisions and artifacts intact.

Live provider calls, hosted dispatch, cloud object transfers and expiry, interactive desktop use, browser journeys against the deployed service and production performance are unverified. The offline lock check assumes an authenticated reference manifest.
