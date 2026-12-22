# LinxGen architecture

```mermaid
flowchart LR
  Web[Next.js or authenticated client] --> API[Convex functions]
  API --> DB[(Projects, revisions, builds and attempts)]
  API --> AI[Structured AI provider]
  API --> Archive[Official package archives]
  API --> Dispatch[GitHub App dispatch]
  Dispatch --> Runner[Ephemeral Actions runner]
  Runner -->|OIDC claim, events and finish| API
  Runner --> Builder[Docker builder and QEMU]
  Runner -->|Multipart PUT and readback| B2[(Private temporary storage)]
  Web -->|Short-lived signed GET| B2
  Spec[Shared TypeScript spec] --> API
  Spec --> Runner
```

## Ownership and boundaries

- **packages/spec** owns the accepted Linux options, package policy, defaults and canonical identity. The configuration subpath isolates YAML parsing from workers that only consume validated JSON. Wire changes require compatibility tests.
- **packages/backend/convex** owns membership, revisions, quota, orchestration and artifact authorization. Actions perform network I/O. Mutations enforce current ownership, check state again and persist transitions atomically. A project has an ordered history. A build points at one revision and may have multiple attempts. Each upload belongs to one attempt.
- **packages/runner** owns the claim protocol, workspace rendering, stage reporting, verification evidence and transfer. The worker contract is an authenticated claim, sequenced events and heartbeats, upload reservations and an idempotent finish. The current claim checks GitHub identity. A future worker pool needs its own authenticated issuer and equivalent isolation before it can implement this contract.
- **builder** owns Linux package transactions, filesystem creation and offline probes. Inputs are data files and fixed scripts. A private dependency image may be reused according to [cache policy](CACHING.md). The final configuration, export and verification still run.

## Lifecycle decisions

The default limits are one active job per owner and two globally. Queue entries older than 24 hours fail in bounded batches. A claim normally has 30 minutes, a missing heartbeat 10 minutes and cancellation a 10-minute grace period. Reconciliation handles uncertain dispatch outcomes. Recoverable worker loss permits a second attempt before upload if no output was verified. The new attempt gets a fresh deadline. Never treat a delayed event from an older attempt as progress on its replacement. Deterministic configuration errors require an edit.

Use `builds.telemetry` for elapsed and stage milliseconds, queue time, retry count, failure code, resolution time, archive cache hit rate and stored bytes. Older rows may lack stage history. Use `admin.overview` for worker utilization. Container timing files distinguish dependency cache hits from archive query hits. These values describe application activity, not provider billing or physical CPU utilization.

## Repository decision

Retain the backend pnpm workspace and independent frontend checkout. A single workspace would permit atomic edits and eliminate source mirroring, but would require combining repository histories, access policy and delivery workflows. Publishing a versioned spec and Convex client would permit independent upgrades but introduces release coordination, registry access and migration work. Neither change is justified by two consumers today.

Run `node scripts/sync-contracts.mjs` from the backend with both repositories side by side. Review unexpected drift before running `node scripts/sync-contracts.mjs --write`. That command updates the frontend mirror and package metadata. Stale entries need individual review. Recheck both repositories, update dependency locks when needed and run the frontend tests and production build. Revisit packaging if consumers multiply or the checkouts can no longer be validated together.

See [pipeline](BUILD_PIPELINE.md) for worker operations and [configuration](CONFIGURATION.md) for revision semantics.
