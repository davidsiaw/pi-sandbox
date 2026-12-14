# pi-sandbox documentation

A throwaway Docker sandbox for running the **pi coding agent** in isolation.
Anything the agent installs (gems, npm packages, pip packages, extra language
runtimes) stays inside the container and can be nuked at will, while your
project files and the skills/extensions you ask the agent to write persist on
the host.

## Contents

- [overview.md](overview.md) — what this is, goals, and the big picture
- [architecture.md](architecture.md) — how the image is built and why, layer by layer
- [usage.md](usage.md) — running the agent with the `pa` launcher, mounts, env toggles
- [runtimes.md](runtimes.md) — how mise manages Ruby/Node/Python and how the cache works
- [yousoro-browsing.md](yousoro-browsing.md) — the `pa-yousoro-browse` tool: fingerprint masking, Cloudflare handling, headed/Xvfb, what it does/doesn't fix
- [screenshot.md](screenshot.md) — the `screenshot_url` tool: renders a URL with JS and writes a PNG **to a file**, where that file goes, and why it refuses to overwrite or to capture a bot-block page
- [console-repl.md](console-repl.md) — the `page_console` / `page_screenshot` / `page_close` tools: one **live** page an agent can send JS to repeatedly and read the console from, so "click this, then look" is expressible; the single chronological stream that mixes agent logging with page errors and 5xx responses, why late errors are never missed, and why an idle browser is worth closing
- [pdf.md](pdf.md) — the `pdf_map` / `pdf_search` / `pdf_read` / `pdf_render` tools: why a `read_pdf(path) -> text` tool drowns the model rather than hanging it (95ms of extraction = 43k tokens), the extract-once/serve-from-cache design, and scanned-page detection
- [video.md](video.md) — the `video` skill: reading a video with `yt-dlp` + `ffmpeg` (metadata → transcript → timestamped contact sheets → full frames) instead of a browser; why the standalone yt-dlp binary with node as its JS runtime, why it is unpinned and installed below pi, and what cannot work (no speech-to-text, DRM)
- [uitag.md](uitag.md) — the `detect_ui_elements` tool: pixel bounding boxes for UI elements so an agent can crop and inspect regions; why it is ONNX-in-Node rather than the 3 GB Python package, and the measured fidelity gap
- [token-usage.md](token-usage.md) — the `pa-token-usage` extension: a daily CSV of tokens/cost per response, why the data lives in the host-mounted extensions dir rather than beside the code, the append-atomicity rule that lets several containers share one file, and the host-side `summarize-token-usage.rb` report
- [cold-warning.md](cold-warning.md) — the `pa-cold-warning` extension: for Claude models, when you send a prompt after the prompt cache expired, shows the idle time and estimated cost of re-writing the whole context (~1.25x input) and lets you restore or cancel with your text kept in the editor
- [server-context.md](server-context.md) — the `pa-server-context` extension: gives `models.json` models the context window their server reports at `GET /v1/models` (llama.cpp's `meta.n_ctx`, vLLM's `max_model_len`, `context_length`), at session start and before each prompt, with no configuration
- [checker.md](checker.md) — the `pa-checker` extension: an opt-in second model that audits an answer before you see it, wired to a `"checker"` key in `models.json`; what the auditor is shown (system prompt, request, tool log, answer), why it gets a read-only tool set enforced three ways, why the revision loop is bounded and always fails open, and why the criticism can only come back as a user-role message
- [build-cache.md](build-cache.md) — why CI builds were 25m and are now 11m: the GitHub Actions 10GB cache cap, base-image tags that move, and the layer order that keeps a source edit from re-running the model bake
- [building.md](building.md) — `build.sh`, dual-arch builds, and the GitHub workflow
- [testing.md](testing.md) — `smoketest.sh` and what it verifies
- [scripts.md](scripts.md) — reference for the (comment-free) Dockerfile and scripts
- [troubleshooting.md](troubleshooting.md) — common problems and fixes

The `Dockerfile`, `build.sh`, `smoketest.sh`, and everything in `scripts/` are
kept comment-free by design; [scripts.md](scripts.md) is their documentation.

## TL;DR

```bash
# build + push the multi-arch image (maintainer)
sh build.sh

# test whatever image is present locally
sh smoketest.sh

# run the agent in any project directory (user)
cd ~/some/project && pa
```

## Repository layout

```
picon/
├── Dockerfile                 # the sandbox image definition
├── build.sh                   # dual-arch (amd64+arm64) build & push
├── smoketest.sh               # end-to-end test of an existing image
├── summarize-token-usage.rb   # host tool: daily report over the pa-token-usage
│                              # CSVs; NOT baked into the image
├── .github/workflows/build.yml# CI: build & push on push/tag/dispatch
├── docs/                      # this documentation
├── pa-context/                # baked always-in-context guidance
│   └── APPEND_SYSTEM.base.md   # env facts injected into pi's system prompt
├── pa-skills/                 # skills baked into the image (subdir per skill)
│   └── <name>/SKILL.md
├── pa-spice-fallback/         # used only when no spice server is up: stub
│   ├── bin/                   # heighliner/kaiser that say so, and a short
│   └── skills/heighliner/     # heighliner skill (see usage.md)
├── pa-extensions/             # extensions baked into the image (subdir per ext)
│   ├── _shared/               # helpers shared by extensions; NOT an extension
│   │                          # itself (no index.ts, so the pa launcher skips it)
│   └── <name>/index.ts
└── scripts/                   # build steps, kept out of the Dockerfile
    ├── install-system-deps.sh # apt packages (build/runtime libs)
    ├── install-node-system.sh # fixed system Node for pi
    ├── install-pi.sh          # the pi agent (global npm)
    ├── pi-patch.mjs           # shared source-patcher for pi (pretty tree + bundle)
    ├── install-browser.sh     # Playwright + Chromium
    ├── install-mise.sh        # mise, system-wide
    ├── setup-home.sh          # writable HOME for arbitrary uid
    ├── merge-append-system.sh # merges host + baked APPEND_SYSTEM at startup
    ├── seed-settings.sh       # seeds settings.json to suppress changelog + Radius ad
    └── entrypoint.sh          # passwd entry + append merge + settings seed
```

The `pa` launcher lives in `~/crun.d/pa` (part of the user's crun toolkit), not
in this repository — the repo only produces the image.
