# Compatibility and verification matrix

## Real Linux checks

WSL Ubuntu, Docker linux/amd64, pinned Debian trixie and Ubuntu noble images from the toolchain lock. Each row used the profile package set plus curl. The numeric column counts newly installed packages proposed by APT on that run. Upgrades are excluded. Repository updates can change those counts.

| Distribution | Profile | Output | APT simulation | Newly installed | Artifact and runtime verification |
|---|---|---|---|---:|---|
| Debian 13 | Minimal | Live ISO | Passed | 34 | Untested |
| Debian 13 | Minimal | Container | Passed | 27 | Verified with current builder and offline smoke (105 installed packages) |
| Debian 13 | XFCE | Live ISO | Passed | 746 | Untested |
| Debian 13 | XFCE | Container | Passed | 738 | Untested |
| Ubuntu 24.04 | Minimal | Live ISO | Passed | 131 | Untested |
| Ubuntu 24.04 | Minimal | Container | Passed | 19 | Verified with current builder and offline smoke (111 installed packages) |
| Ubuntu 24.04 | XFCE | Live ISO | Passed | 1234 | Untested |
| Ubuntu 24.04 | XFCE | Container | Passed | 1166 | Untested |

The simulations used fresh official indexes inside the pinned images with apt-get install -s --no-remove. Minimal disabled recommendations. XFCE enabled them. No plan required removals. No simulation installed the proposed packages. Debian's live-build defaults and the Ubuntu bootstrap environment can introduce additional dependencies.

The earlier minimal builds were exported, loaded into Docker, and smoke-tested offline with 105 Debian and 111 Ubuntu installed packages. The builder and smoke checks subsequently changed. A 4 KiB prefix of the real Debian archive was separately tested against the new verifier and rejected as truncated before Docker load. The current Debian archive also passed independent environment and inventory comparison. Removing one row from a copy of its expected package list caused the verifier to reject the same archive with a package inventory mismatch. Test archives are local and excluded from Git.

## Qualification still required

This WSL environment lacked QEMU and OVMF. The real ISO builders require privileged Docker mounts. No host packages, permissions or virtualization settings were changed. Qualify all four ISO profiles on an isolated worker using [the build procedure](BUILD_PIPELINE.md), including independent filesystem checks, BIOS and UEFI serial markers, and XFCE display checks. Mark an ISO passed only after all required gates succeed. Complete both XFCE container builds and run the offline checks. Large XFCE downloads were outside the measured minimal workload.

## Automated checks

Run `pnpm check` and `pnpm shellcheck` from the backend root using the repository toolchain. The inventory tests reject empty, malformed, duplicate and wrong-architecture rows. Pipeline tests exercise cancellation, package omissions, partial boot failures, manifest upload failure, checksum propagation and storage errors using test doubles. These tests do not establish a boot, a cloud transfer or a real AI generation. Consult [implementation status](IMPLEMENTATION_STATUS.md) for integration coverage.
