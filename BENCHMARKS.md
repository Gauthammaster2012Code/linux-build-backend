# Container benchmark

## Method

WSL Ubuntu 24.04, Docker 29.1.3 legacy builder, linux/amd64, pinned distribution image already local. The Debian 13 minimal fixture requests curl and includes ca-certificates, locales and tzdata. Each run changes the attempt identifier. Timing starts immediately before the container build script and ends after loading the archive and passing the offline smoke test. All numbers are wall-clock seconds at one-second resolution. Docker startup, image commits, layer extraction, locale generation and miscellaneous overhead are included in totals. Dependency preparation starts from an existing pinned root filesystem, so no separate base bootstrap was measured.

An earlier pre-change run recorded 98 s total for Debian minimal, including 16 s metadata, 35 s downloads, 23 s installation, 5 s export and 3 s verification. That was a separate session with different network throughput. Do not use it as a controlled comparison. The new runs below include concurrent archive activity.

| Run | Resolve | Download | Install | Export | Verify | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Debian minimal, old builder | 16 | 35 | 23 | 5 | 3 | 98 |
| Debian minimal, earlier empty cache | 39 | 110 | 36 | 8 | 9 | 252 |
| Debian minimal, paired cold | 71 | 52 | 26 | 10 | 9 | 203 |
| Debian minimal, paired warm | 42 | 0 | 0 | 9 | 7 | 84 |
| Debian minimal, timezone edit | 42 | 0 | 0 | 9 | 7 | 84 |
| Ubuntu minimal, cache disabled | 118 | 62 | 30 | 7 | 7 | 264 |

## Observations

The paired Debian repeat and Asia/Kolkata edit each took 84 s, a 2.42× speedup over 203 s cold (59% less wall time). Both recorded a hit and matched the cold release digests and installed inventory. Each still exported, reloaded and verified the result. Package download and install went from 78 s combined to zero. Resolution also varied by 29 s, so attributing all 119 s saved to caching would overstate its effect. The same harness rejected a deliberately missing package without producing an archive. Ubuntu passed with 111 installed packages. This is one paired trial on a private daemon. Production GitHub-hosted workers start fresh.

The empty-cache Debian archive was 72 MiB rounded, with 105 packages. When the Debian security InRelease digest changed from 0f039dcc… to 735b5326… on the first repeat, the builder correctly rejected the previously cached layer and installed a new dependency closure. Using a live archive means matching configuration alone cannot guarantee matching artifacts. The key restriction on speedup is fresh metadata transfer, which remains mandatory.

No backend scheduling, AI inference, remote upload, readback, ISO compression, QEMU or end-user download is included. XFCE package plans and other static checks cannot substitute for full build measurements. No prebuilt base fleet is justified from these samples. No evidence establishes byte-identical artifacts or a 10× speedup.

## Reproduce

On a trusted single-tenant Linux Docker worker, run the following from the backend root. Supply a workspace containing build.env, packages.container.list and packages.requested.list as rendered by the runner.

    bash builder/container/benchmark.sh /absolute/path/to/rendered-workspace

The harness creates an isolated cache, tests a repeated build and a timezone edit, compares inventories and requires an invalid package to fail. It prints a temporary directory for inspection. A signed metadata change invalidates the trial and requires repeating it. The benchmark intentionally preserves logs and archives for inspection. Retire the private cache tags and temporary directory after review, as described in CACHING.md.
