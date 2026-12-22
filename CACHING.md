# Container caching

## Operating model

The container builder runs two phases. A fresh pinned linux/amd64 container reads official sources, the recommendation policy and the effective package list. It updates signed indexes with strict APT error handling and simulates the entire install. A miss downloads and installs the resolved packages, records signed release digests and commits this dependency layer. A hit reuses the existing layer after comparing the freshly verified InRelease hashes. Final configuration always runs in an uncached Docker build, followed by inventory extraction, export, archive reload and offline smoke testing. The runner still checks requested packages and uploads a new manifest.

    digest + sources + effective package plan + scripts
                        |
            signed APT refresh and simulation
                        |
            exact release match? ---- no ----> install and commit
                        |                           |
                       yes                          |
                        +--------> configure <------+
                                       |
                         export -> reload -> smoke

## Scope and invalidation

The index key hashes architecture, pinned image reference, repository definition, package list, recommendation flag, package installation script and container builder script. The pinned digest fixes the release, initial filesystem and APT toolchain. The signed release digests bind available versions and dependency metadata. The profile enters via its effective packages and recommendations. A package or desktop change misses when its effective plan changes. A timezone or hostname edit reuses the package layer. Final scripts run every time. No previous boot or verification claim is reused.

Cache entries reference Docker content IDs and validate the layer key label. An invalid ID, missing image or wrong label results in a miss. A read failure or failed signed-index check stops the build. A per-key flock serializes writers, and a same-directory rename publishes the index. The immutable dependency image can contain package choices, so it is **private**. No credentials, prompt, hostname, locale, timezone, user identifiers or account settings are passed to dependency preparation. Docker access and cache ownership are trusted operator privileges.

## Enable on a dedicated worker

Caching is off by default. Use a private Docker daemon and private local filesystem per trust domain, restricted to one tenant. Never mount the index into an untrusted build. Never share it through GitHub cache or a public registry. Standard GitHub-hosted jobs get no persistent cross-job speedup. A fresh daemon still pulls the digest-pinned base.

On a single-user Linux worker with Docker, flock and an absolute local cache path, run from the backend root with a runner-rendered workspace.

    export LINXGEN_PRIVATE_CACHE_DIR="$HOME/.cache/linxgen-deps"
    bash builder/container/build.sh "$WORK"
    bash builder/verify/container-smoke.sh "$WORK"

The directory must belong to the process running the builder and have mode 0700. For a sudo-based worker, configure the path in a trusted root-owned worker environment or a narrowly scoped operator wrapper. Default sudo normally clears this variable. Do not enable global environment preservation. No changes to hosted runner privileges are required.

To invalidate a single entry, drain that worker, remove its matching key.id and untag only the corresponding linxgen-local-cache:KEY image on the dedicated daemon. Monitor disk usage and retire idle keys under an operator-set budget. No automatic LRU eviction is implemented. Release changes replace the named tag on the next successful miss. For security updates refresh the pinned base digest through normal qualification and rebuild.

## Limits

No multi-tenant layer sharing, snapshot hosting, ISO caching or prebuilt XFCE image distribution is enabled. Exact plan matching avoids unintended upgrades from stacking application installs on an old dependency closure. Changing a package therefore currently reuses only the pinned base filesystem. A complete repeated build still incurs fresh signed metadata lookup, configuration, export, verification and transfer. See BENCHMARKS.md.
