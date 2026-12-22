# LinxGen build pipeline

## From request to image

```mermaid
flowchart TD
    P[Prompt] --> AI[Structured AI response]
    AI --> V[Schema and package policy]
    C[Imported YAML or JSON] --> V
    V --> R[Immutable project revision]
    R -->|Review or edit| C
    R -->|Automatic or explicit start| Q[Owner-scoped queue]
    Q --> W[GitHub Actions claim]
    W --> A[Signed APT indexes and dependency simulation]
    A --> I[Live ISO]
    A --> D[Container]
    I --> B[SquashFS checks and BIOS + UEFI boots]
    D --> S[Archive load and offline smoke test]
    B --> M[Per-output image and manifest]
    S --> M
    M --> U[Multipart upload and SHA-256 readback]
    U --> F[Backend finish and retention]
    F --> G[Owner-authorized signed download]
```

The diagram shows successful paths. A review-only request ends with a revision. Editing creates another revision. The AI supplies structured data only. The runner renders fixed files and invokes fixed commands with argument vectors. See [configuration](CONFIGURATION.md) and [architecture](ARCHITECTURE.md) for the public contract and retry rules.

## Worker inputs and checks

The job claims an attempt using GitHub OIDC and the dispatch nonce. It receives an attempt-scoped capability, limits, and a resolved specification. The runner creates a private attempt workspace with a literal key-value file and package lists for the requested software and each output. It chooses a pinned base from `builder/toolchain.lock.json`. The job needs an amd64 Linux worker and Docker. Only ISO requests run host virtualization setup.

The archive lookup checks package names. The worker verifies the actual transaction on signed indexes with APT and rejects failed updates, unavailable packages and conflicting plans. A simulation against the pinned image is preliminary. The final installed database is authoritative. Every requested package needs a nonempty installed version and the inventory must contain only amd64 or architecture-independent rows. Malformed or duplicate entries fail validation.

### Live ISO

The unprivileged Docker preflight precedes a privileged build. Use disposable isolated Linux workers for this step. Debian uses live-build. Ubuntu uses debootstrap, Casper, SquashFS and GRUB. The builder extracts the shipped SquashFS from the completed ISO with xorriso, compares the embedded configuration and boot marker, then queries the extracted dpkg status database. Both SeaBIOS and OVMF must independently boot the ISO in QEMU with networking disabled. The serial marker must report the selected profile. XFCE additionally needs an active display manager, an installed XFCE session executable and an X display socket. These checks do not exercise an interactive login.

For a generated attempt workspace, run the following from the backend root on a prepared disposable worker. Set WORK to the absolute workspace and PROFILE to minimal or xfce. The build uses privileged Docker. Do not run it on a shared host.

```bash
bash builder/build-iso.sh "$WORK"
for mode in bios uefi; do
  bash builder/verify/iso-boot.sh "$WORK/out/linxgen.iso" "$mode" "$PROFILE" 900 "$WORK/out/serial-$mode.log" || exit 1
done
```

### Container

Run these commands with a fresh workspace containing the renderer outputs.

```bash
bash builder/container/build.sh "$WORK" &&
  bash builder/verify/container-smoke.sh "$WORK"
```

The builder removes the local tag after exporting. The verifier refuses an existing tag, checks gzip integrity and loads the archive. It checks the actual image platform, compares the embedded build settings and independently queries the loaded image's package database. All test containers have networking disabled. The smoke command checks requested package installation, timezone, locale, LANG, package tools and dpkg audit. The tag is removed on exit. See [cache policy](CACHING.md).

## Qualification and local download verification

The manual GitHub Actions workflow **Qualify Linux images** exercises all eight combinations with curl and up to two concurrent disposable jobs. It bypasses the AI, queue and object store. Run it on a reviewed revision only after authorizing Actions usage. Review every job's logs, installed count, byte size and digest before updating the matrix. Failed jobs do not qualify an output.

After downloading a manifest and image, check the manifest against the SHA-256 from the authenticated artifact metadata. From the backend root with dependencies installed and Node 24, run either command below.

```bash
node scripts/verify-lock.mjs manifest.json container.tar.gz
node scripts/verify-lock.mjs manifest.json container.tar.gz previous-manifest.json
```

Substitute the ISO path and its own manifest for a live image. The first command checks the configuration hash, package records and artifact bytes. The optional comparison also requires matching configuration, output, base and installed package versions and architectures. It reports changed provenance and whether the image digest is identical. This is an offline consistency check. A manifest obtained from an untrusted source cannot authenticate itself. Legacy manifests lack some required fields.

## Evidence and failure recovery

The runner records step durations in milliseconds and available script measurements in seconds. Each output manifest records the resolved configuration and hash, attempt and build identifiers, builder revision, pinned image, repository identities, installed packages with architecture and exact versions, and the image digest and size when uploaded. Signed index digests are recorded where retained. A moving mirror can lose old packages. This manifest documents the result without guaranteeing a future byte-identical build.

An image needs its own completed manifest, matching hashes and package evidence, plus the checks for its type. Readback performs a second transfer, which contributes to upload time and storage egress. A failed output cannot be downloaded as a verified image. Inspect the event stream and per-output errors before retrying.

| Symptom | Action |
|---|---|
| APT update fails | Check the official mirror, clock, signing key and network. Keep signature checks enabled. |
| Dependency solution fails | Inspect APT diagnostics, revise conflicting names, and validate the new revision. |
| Boot marker absent | Inspect the matching serial log, firmware, kernel and systemd unit. Confirm KVM access or allow software emulation time. |
| Manifest or hash mismatch | Discard the affected transfer, check storage and worker logs, and retry with a fresh attempt. |
| Worker disappears | Check the workflow run, last heartbeat, cancellation and reconciliation records before manual recovery. |

See [operations](docs/operations.md) for existing deployment procedures and [test matrix](TEST_MATRIX.md) for demonstrated coverage.
