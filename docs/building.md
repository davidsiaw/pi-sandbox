# Building & publishing

The image is published to Docker Hub as **`davidsiaw/pi-sandbox`**, built for
both `linux/amd64` and `linux/arm64`.

## Local build: `build.sh`

```bash
bash build.sh                       # build both arches and push :latest
PUSH=0 bash build.sh                # build both arches without pushing
TAG=dev bash build.sh               # override the tag (default: latest)
PI_VERSION=0.80.3 bash build.sh     # pin a specific pi release
TAGS="davidsiaw/pi-sandbox:latest davidsiaw/pi-sandbox:0.80.3" bash build.sh   # multiple tags
```

### What it does

1. Registers QEMU binfmt handlers (via `tonistiigi/binfmt`) so foreign
   architectures can be built locally. Skipped when `SKIP_QEMU=1` (CI already
   sets up QEMU with an action).
2. Creates (once) and selects a buildx builder using the `docker-container`
   driver, which is required for multi-arch builds.
3. Runs `docker buildx build --platform linux/amd64,linux/arm64` and, unless
   `PUSH=0`, pushes the result.

### Environment variables

| Variable    | Default                          | Meaning |
|-------------|----------------------------------|---------|
| `IMAGE`     | `davidsiaw/pi-sandbox`           | image repository |
| `TAG`       | `latest`                         | image tag |
| `PLATFORMS` | `linux/amd64,linux/arm64`        | target platforms |
| `PUSH`      | `1`                              | push to the registry (`0` = build only) |
| `BUILDER`   | `pi-sandbox-builder`             | buildx builder name |
| `SKIP_QEMU` | `0`                              | `1` = don't run the binfmt install step |
| `PI_VERSION`| `latest`                         | pi release to install (passed as `--build-arg`) |
| `PA_RUBY_VERSION` | Dockerfile default (`4.0.10`) | default Ruby to pin (passed as `--build-arg`) |
| `TAGS`      | —                                | space-separated tag list; overrides `TAG` when set |

### Important: multi-arch images can't be loaded locally

`docker buildx` with multiple platforms produces a manifest list that the local
Docker daemon can't `--load`. So:

- `bash build.sh` (PUSH=1) pushes to the registry; the image is **not** left in
  your local daemon.
- `PUSH=0 bash build.sh` only verifies the build; nothing is loaded either.

To get a locally-runnable image (e.g. to smoke-test), build a **single** arch
with `--load`:

```bash
docker buildx build --platform linux/arm64 -t davidsiaw/pi-sandbox:latest --load .
# or on amd64 hosts: --platform linux/amd64
```

Then `bash smoketest.sh` can test it. See [testing.md](testing.md).

### Build time

The amd64 leg built under QEMU emulation on an arm64 Mac is **slow** (Chromium
download plus any source compilation). The native leg is fast. CI builds each
arch on native runners where possible, which is quicker.

## CI: `.github/workflows/build.yml`

Two jobs: a lightweight **check** that decides whether to build, and the
**build** that runs only when check says so.

Triggers:

- **schedule** (daily `cron`) — checks npm for a newer pi and `jdx/ruby` for a
  newer Ruby patch release, and builds if either one isn't in the published image yet
- **push** to `master` or a `v*` tag — always builds (source changed)
- **workflow_dispatch** — manual, with optional `pi_version` (blank = npm
  latest), `ruby_version` (blank = newest prebuilt in `RUBY_SERIES`) and
  `force` (build even if the tag already exists)

### The check job

1. Resolves the pi version: the `pi_version` input if given, else npm's
   `@earendil-works/pi-coding-agent@latest`.
2. Resolves the default Ruby: the `ruby_version` input if given, else the newest
   stable release in `RUBY_SERIES` (`4.0`) on
   [`jdx/ruby`](https://github.com/jdx/ruby/releases) that has **both** the
   `x86_64_linux` and `arm64_linux` tarballs. That's where mise downloads its
   prebuilt Rubies from. Upstream ruby-lang.org (or `mise latest`) would be the
   wrong source: a release shows up there before its prebuilts are published,
   and pinning it then would make `mise install ruby` compile from source.
3. Decides `should_build`:
   - push event → always true
   - `force=true` → true
   - `davidsiaw/pi-sandbox:<version>` doesn't exist on Docker Hub (checked
     via the registry tags API) → true
   - it exists but its `pa.ruby.version` label isn't the resolved Ruby → true.
     This is what ships a Ruby security release without waiting for pi. Images
     from before the label existed count as stale, so they get rebuilt once.
   - otherwise → skip
4. Exposes `pi_version`, `ruby_version` and `should_build` as outputs.

### The build job

Runs only when `should_build == 'true'`. It first builds a single-arch
(`linux/amd64`) image, loads it locally, and runs `smoketest.sh` against it.
Only if the smoke test passes does it build both arches with
`--build-arg PI_VERSION=<version>` and `PA_RUBY_VERSION=<ruby>` and push two tags: `:latest` and
`:<version>`. (Multi-arch images can't be loaded locally, hence the separate
load-and-test build; the buildx cache makes the second build cheap.) The
`:<version>` tag (and its Ruby label) is what the next scheduled check looks
for, so each pi release is built once, plus once per Ruby patch release.

Steps: checkout → setup QEMU → setup buildx → log in to Docker Hub →
build+load amd64 → smoke test → build-push both arches.

### Layer cache

> Measured effect and the full rules: **[build-cache.md](build-cache.md)**.
> CI went 25m -> 11m; the run that introduces a cache change is itself slow.

The cache lives in a **registry** tag, `davidsiaw/pi-sandbox:buildcache`, not in
the GitHub Actions cache:

```yaml
cache-from: type=registry,ref=davidsiaw/pi-sandbox:buildcache
cache-to:   type=registry,ref=davidsiaw/pi-sandbox:buildcache,mode=max,image-manifest=true,oci-mediatypes=true
```

`type=gha` does not work for an image this size. The Actions cache is capped at
**10 GB per repository** with LRU eviction; the image is ~3.8 GB and `mode=max`
exports every intermediate layer for **both** architectures, so it exceeded the
budget and evicted itself between runs. The symptom was a README-only push
rebuilding from `apt-get`.

Two further details worth keeping:

- **Only the multi-arch step writes.** Both steps used to write `type=gha` with
  no `scope`, so the amd64-only export and the multi-arch export overwrote each
  other on every run. The test build now reads only; whatever it builds is still
  reused by the push step through the builder's local cache, since both run in
  the same job on the same buildx instance.
- **`mode=max`, not `min`.** Only `max` caches the `uitag-export` stage, whose
  ~1 GB torch install never appears in the final image and would otherwise
  re-run on every build.

### Base images are pinned by digest

Both `FROM` lines pin a **manifest-list** digest rather than a tag.
`debian:trixie-slim` and `python:3.13-slim` are moving tags; when upstream
re-pushes one, every layer beneath it is invalidated — for the Debian pin that
means apt, Node, Chromium, mise and CloakBrowser all rebuild.

Bump them deliberately, and take the digest of the **list**, not of one
architecture, or the multi-arch build loses the other arch:

```bash
docker buildx imagetools inspect debian:trixie-slim | head -3   # Digest: sha256:...
```

### Required repository secrets

| Secret               | Value |
|----------------------|-------|
| `DOCKERHUB_USERNAME` | `davidsiaw` |
| `DOCKERHUB_TOKEN`    | a Docker Hub access token (Account → Settings → Security → New Access Token) |

### Tagging

- Every build publishes both `:latest` and `:<pi-version>` (e.g. `:0.80.3`).
- The versioned tag doubles as the "already built this release" marker the
  scheduled check keys off.

## Customizing the pinned Node for pi

pi's system Node major version is a build arg:

```bash
docker buildx build --build-arg PI_NODE_MAJOR=20 ... .
```

This only affects the Node that pi itself runs on. Project Node versions are
independent and managed by mise at runtime.

## Pinning the pi version

The pi release installed into the image is a build arg (default `latest`):

```bash
docker buildx build --build-arg PI_VERSION=0.80.3 ... .
```

The scheduled CI passes this automatically so each published image pins an
exact pi release and is tagged with it.
