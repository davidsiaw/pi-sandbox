# pi-sandbox

A throwaway Docker sandbox that gives your **AI coding agent** everything it needs to guide and accelerate your software engineering — without polluting your machine. Works on **macOS, Linux, and WSL on Windows**.

Run `pa` (pi **a**gent) in any project directory and the agent gets a full-featured workspace: runtimes on demand, web browsing that actually works, PDFs (even scanned ones), live browser debugging, and semantic search over your codebase. Global installs stay in the container and are cleaned up on exit — **your project files and any skills/extensions the agent authors persist on the host.**

**This sandbox does not contain an LLM. Bring your own.** Model setup and config files are covered in the [pi-agent docs](https://github.com/earendil-works/pi) — this repo is just the sandbox. Cloud providers work great, and **local models are totally usable too** (ollama, LM Studio, etc.) — no lock-in.

This sandbox runs the **pi coding agent** — an AI pair programmer that actually understands your codebase, browses the web like a human, reads PDFs (even scanned ones), and debugs live pages with you. If you've been using pi, the transition to `pa` is seamless: same agent, same skills and extensions, just a sandboxed workspace that cleans up after itself. If you're new to pi, you're in for a treat.

## What the agent can do

You don't call these yourself. They are tools the agent has, so you just ask it to do things.

### PDFs

The agent can map, search, read and render PDFs. Sometimes a PDF is just scanned images with no text layer. In that case it renders those pages to PNG and reads them with a vision model, so old specs and datasheets are fine too.

### Images

Give it a screenshot, a diagram or a photo and it looks at it. If the model you're using can't see images, it hands them off to one that can.

### Videos

Give it a YouTube (or Vimeo, X, plain `.mp4`) link or a local file. It downloads it with `yt-dlp`, gets the transcript from the subtitles, and uses `ffmpeg` to make timestamped contact sheets it can read. So it can tell you what was said *and* what was on screen, and when.

### Screenshots

It can render any URL (including `localhost`) in Chromium and screenshot it. Then it can find the UI elements in the screenshot, crop to each one and read it. That's how it checks a layout instead of guessing.

### Browsing the web

Most sites block headless browsers and `curl`, so the agent doesn't use them. It browses with a fingerprint-masked Chromium that waits out Cloudflare challenges and backs off when rate limited. If that still gets blocked it switches to **CloakBrowser**, a Chromium with 71 C++ patches that gets past reCAPTCHA v3 and Turnstile. It can also scroll infinite feeds.

### Debugging a live page

Sometimes you have a bug like "I click this and X happens". In this case the agent opens the page, clicks around, runs JS in it (top-level `await` works) and reads the console as it goes. The page stays open between calls, so anything that errors late still shows up.

### Installing things without sudo

There's no `sudo` in the container, on purpose. When the agent needs a tool it runs

`pa-apt install jq`

which resolves dependencies and unpacks into `~/.local/pa-apt` without root. It's gone when the container exits, like everything else.

### Language runtimes

Ruby 4.0 is ready to go. Other versions of Ruby, Node or Python are prebuilt and take a few seconds through [mise](https://mise.jdx.dev/):

`mise install python@3.12`

If your project has a `.ruby-version` or `.mise.toml`, that wins. Runtimes are kept in a docker volume, so you only fetch each one once.

### Other stuff that is already installed

`ripgrep` and `fd` for searching code, a DNS fallback for when the network is being weird, and a layer cache so rebuilding the image is fast.

### Resuming sessions

Sessions are saved in `.pi-sessions/` in your project, not in the container, so they survive. When pi exits it prints the command to pick up where you left off:

`pa --session <id>`

### Token usage

`summarize-token-usage.rb` (and the `-week` / `-month` versions) tell you how many tokens you've been using, per session.

Published to Docker Hub as **`davidsiaw/pi-sandbox`**

## Getting Started

### Try it in one command

```bash
cd ~/some/project && pa
```

That's it. The agent gets a full workspace and you get an AI pair programmer that can search your codebase by meaning, read PDFs (even scanned ones), browse the web past bot blocks, debug live pages with you, and install anything on demand. When you're done, the container exits clean — your files are untouched.

### Use it every day (optional)

`pa` is part of the [crun.d](https://github.com/davidsiaw/crun.d) toolkit. To make it available everywhere:

```bash
cd $HOME
git clone https://github.com/davidsiaw/crun.d
export PATH=$HOME/crun.d:$PATH
```

To keep it on your `PATH` permanently, add the export to your shell config (`~/.bashrc`, `~/.zshrc`, etc.) — put it wherever makes sense for your setup.

### Prerequisites

- **Docker** — the sandbox is a Docker image, so you need Docker installed and running
- **An LLM** — after `pa` starts, run `/login`. Cloud providers (OpenAI, Anthropic) or local models (ollama, LM Studio) both work; config details are in the [pi-agent docs](https://github.com/earendil-works/pi).

## For Maintainers

```bash
# build + push the multi-arch image
sh build.sh

# test an existing local image
sh smoketest.sh
```

## A note on who this is for

This toolchain assumes comfort with Docker, shell configuration, and command-line workflows — it's aimed at experienced developers. If any of that sounds unfamiliar, **that's okay!** You might prefer a UI-based coding assistant instead. There's no shame in it, and you'll probably have more fun with a point-and-click tool.

## Documentation

Full docs are in [`docs/`](docs/README.md) — including architecture, troubleshooting, and how each agent capability works under the hood.
