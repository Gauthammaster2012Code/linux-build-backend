# Backend audit

Scope covers the two local repositories and the Linux toolchain. This is a source and local execution review. No production settings or customer objects were inspected. See the [matrix](TEST_MATRIX.md) for evidence.

| Boundary | Failure investigated | Change and remaining risk |
|---|---|---|
| Prompt and identity | A reused client ID could return an earlier edit. Provider setup failures could consume quota. | Scope replays to the owner and compare request inputs. Reject conflicting reuse. Check provider availability before charging. Clients need a new ID for new intent. |
| AI and validation | Repair could drop software. Defaults differed at generation and rendering. | Retain explicitly listed names across repairs, parse structured Packages lines, use one spec resolver and expose review-only revisions. Natural language alone cannot prove intent. Review the resolved package list. |
| Archive lookup | Name lookup cannot prove a dependency transaction. Transient responses could resemble missing packages. | Distinguish unavailable archives from absent names. Fail malformed responses. Suggest alternatives without substitution. Simulate with APT on the target architecture and verify the installed closure. A live mirror can change between steps. |
| Admission and queue | Simultaneous dispatch, stalled attempts and late timeout callbacks could consume capacity or affect a retry. | Serialize admission and claims, bound queue residence, check current attempt and deadline, reconcile missing workers and release slots on terminal transitions. The scheduler considers a bounded window of 100 queued rows. Monitor fairness at higher volume. |
| Runner | Repeated events, quiet boots and cancellation races could misreport outcomes. | Sequence batches, heartbeat independently, bind claims to the workflow and attempt, and condition finish on current state. Exercise real workflow cancellation before release. |
| Builder | A host inventory or successful command alone could conceal missing software in the shipped image. | Inspect the exported filesystem or freshly loaded image and validate requested packages, environment and architecture. Require both firmware boots for live media. XFCE and ISO runtime coverage remains open. |
| Transfer | A matching byte count cannot detect same-length corruption. | Stream back uploads, check SHA-256, bind manifest to output and attempt, gate ancillary files on runner confirmation. Existing records retain their previous semantics. A trusted worker still supplies the evidence. |
| Retention | Interrupted multipart transfers and failed cleanup can leave bytes reserved. | Keep failed cleanup retryable, bound incomplete transfers and save holds, protect active uploads from premature cleanup. Reconcile bucket inventory and charges during staging. |
| Download | A signed link could outlive retention or refer to truncated data. | Check member ownership, verification, expiry and remote size before signing. Limit link lifetime to remaining retention. Verify downloaded bytes against a trusted digest. |
| Diagnostics | Raw command output or error URLs may contain secrets. | Redact known credential forms and avoid signed URLs in readback exceptions. Redaction cannot recognize arbitrary sensitive free text. Restrict log access and avoid prompts containing secrets. |

## Release risks

The privileged ISO builder requires a disposable worker isolated from tenants and long-lived credentials. Keep the package cache private and disabled on shared hosts. Measure full transfer cost including readback. Test failure and cancellation during each external handoff before raising concurrency. [Implementation status](IMPLEMENTATION_STATUS.md) lists pending qualification.
