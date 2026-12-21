# Anthropic OAuth (pa-anthropic-oauth)

Routes Claude requests through a local proxy that presents them as a
first-party client, so a Claude Pro/Max subscription can be used from pi.

## Architecture

```
pi ──► auth2api (:8317) ──► api.anthropic.com
         │
         ├─ reads OAuth tokens from ~/.pi/agent/auth2api/
         ├─ injects billing headers, beta flags, SDK fingerprint
         ├─ relocates third-party system prompts into the first user
         │  message (patched at build time — see scripts/patch-auth2api.sh)
         └─ tolerates a refresh token rotated by another container
            (same patch — see "Concurrent containers" below)
```

The extension itself is thin: it owns the OAuth PKCE flow and writes token
files. auth2api owns request cloaking and forwarding. The two communicate
only through the filesystem (`~/.pi/agent/auth2api/`) and the local HTTP
port — the extension never spawns auth2api directly (doing so from inside
pi's process tree corrupts the raw-mode TUI).

auth2api is launched by `scripts/start-auth2api.sh`, which the entrypoint
starts in a detached session (`setsid` + `/dev/null`). The watcher polls
for `claude-*.json` token files, writes `config.yaml`, then `exec`s
auth2api.

## Files

| Path | Role |
|------|------|
| `pa-extensions/pa-anthropic-oauth/index.ts` | OAuth flow, model catalog, usage status bar |
| `scripts/start-auth2api.sh` | Watcher: waits for tokens, launches auth2api |
| `scripts/patch-auth2api.sh` | Build-time patches: cloaking + shared-token refresh + 401 recovery |
| `scripts/seed-auth.sh` | Rebuilds the `anthropic-oauth` entry in the ephemeral `auth.json` from `claude-*.json` |
| `Dockerfile` | Clones + patches + builds auth2api, bakes watcher |

## Setup

The `pa` launcher must bind-mount the token directory so credentials
persist across container restarts:

```bash
mkdir -p "$PI_HOME/agent/auth2api"
mounts+=(-v "$PI_HOME/agent/auth2api:/home/agent/.pi/agent/auth2api")
```

That mount is what makes the login durable. `auth.json` is **not** mounted — it
is seeded fresh into the ephemeral home each boot by `scripts/seed-auth.sh`,
which rebuilds this provider's entry from the newest readable `claude-*.json`
in the persisted directory above. The entry is only a stub (access/refresh copied
from the token file, plus a 12h expiry pi accepts), so throwing it away costs
nothing and no re-login is needed. See
[usage.md](usage.md#credentials-the-authjson-trade-off).

First login:

```
/login anthropic-oauth
  → choose "Manual"
  → open the URL in a host browser
  → paste the authorization code shown on console.anthropic.com
/model anthropic-oauth/claude-opus-5
```

After that, `pa` starts auth2api automatically on every boot.

## Concurrent containers (one token, many refreshers)

`~/.pi/agent/auth2api` is a **host mount shared by every running pa
container**, but each container runs its **own** auth2api, with its own
in-memory copy of the token and its own 60s refresh timer. Anthropic
rotates the refresh token on every use and invalidates the previous one,
so the moment one container refreshes, every other container is holding a
dead refresh token.

Unpatched, that produced this failure — reported as "it works for a while,
then every request fails, and restarting `pa` fixes it without logging in
again":

```
Error: 503 {"error":{"message":"Configured account requires re-authentication"}}
```

The chain: refresh gets `400 invalid_grant` → auth2api records an
account-level `auth` failure → cooldown → with a single account, "in
cooldown" means `getNextAccount()` returns nothing → that 503. The 60s
timer then retries the same dead token and re-arms the cooldown (10 min,
doubling to a 60 min cap), so it never recovers on its own. A restart
fixes it because a fresh process loads the winner's rotated token from the
shared dir. Signature in `~/.pi/agent/auth2api/auth2api.log`:

```
[anthropic] account <email> cooled down for 3600s (auth)
[anthropic] token refresh failed for <email>: Token refresh failed (400):
  {"error": "invalid_grant", "error_description": "Refresh token not found or invalid"}
```

`scripts/patch-auth2api.sh` fixes this in `accounts/manager.ts`, in two
independent halves:

1. **`refreshAll()` reconciles from disk first.** `reload()` already adopts
   a token rotated by someone else and clears the failure state; calling
   it means a container picks up the winner's token rather than refreshing
   a dead one — and then has nothing to refresh.
2. **A failed refresh no longer cools down an account whose _access_ token
   is still valid.** Those are different things: the access token keeps
   working for hours after the refresh token rotates away. Serving with it
   is correct, and it is what turns the remaining race (both timers firing
   within the same second) from a dead session into one log line. Once the
   access token really has expired, the old cooldown behaviour applies, so
   a genuinely revoked credential still surfaces as re-auth-required.

Not done: a cross-container refresh lock. With (1) the collision window is
~1s per 4h rotation, and with (2) the loser costs nothing.

### `401 OAuth access token has been revoked`

Same race, one step further: when another container refreshes, Anthropic
revokes the old **access** token as well, so this container's in-memory
token dies before its 60s `reload()` notices. Upstream's 401 handler only
retries via refresh, which presents the equally dead refresh token
(`invalid_grant`), so the 401 reached pi. Restarting worked because a fresh
process reads the winner's token from disk.

Patch 3 in `scripts/patch-auth2api.sh` (`utils/http.ts`): on 401, `reload()`
first and retry if disk had a different access token; else refresh as
before; if that fails, `reload()` once more and retry. Each step runs at most
once per request, so a truly revoked login still surfaces as 401. Recovery
logs `401: adopted rotated token from disk for <email>, retrying` in
`auth2api.log`.

### Unfixed suspect: a hung refresh wedges everything

Guess, not observed. Look here first if "restart fixes it" comes back.

`refreshTokens()` in `src/auth/oauth.ts` calls `fetch(TOKEN_URL, …)` with
**no timeout or AbortSignal**. If that request ever hangs (no response, no
error):

- `acct.refreshPromise` never settles.
- `refreshAll()` never reaches its `finally`, so `this.refreshing` stays
  `true`, and every later 60s tick returns at once. The disk reconcile from
  patch 1 stops running for good.
- `performReload()` awaits all in-flight `refreshPromise`s before reading
  disk, so a direct `reload()` hangs as well. That includes the one patch 3
  runs on a 401, so the request hangs too, instead of failing.
- `refreshAccount()` hands later callers the same stuck promise.

Only a new process clears it. What to look for in `auth2api.log`: a
`refreshing token for <email>…` line that is never followed by `token
refreshed` or `token refresh failed`, with no `reload:` lines after it.

Likely fix (another patch in `scripts/patch-auth2api.sh`): pass
`signal: AbortSignal.timeout(30_000)` to that `fetch`. The abort makes
`refreshTokens` throw a `TimeoutError` (not a `RefreshTokenExhaustedError`),
which goes down the existing failure path (`refreshTokensWithRetry` retries,
then patch 2 handles it). Write a failing test first: stub `globalThis.fetch`
with a promise that never resolves, then check that `refreshTokens()`
rejects instead of hanging.

## Model list

`loadModels()` builds the provider's catalog from the JSON model catalogs
shipped inside pi (`…/pi-ai/dist/providers/data/`), which are refreshed on
every pi release. It unions the `anthropic-messages` section of **all** of
them — not just `anthropic.json` — because the aggregator catalogs
(`openrouter`, `vercel-ai-gateway`, `github-copilot`, `cloudflare-ai-gateway`,
`opencode`) often list a new Claude a release earlier. Ids are mapped back to
Anthropic API form (`anthropic/claude-opus-5.5` → `claude-opus-5-5`);
`anthropic.json` is merged first, so its cost/limits win and the others only
add models it lacks.

Everything in this list is sent verbatim to `api.anthropic.com`, so ids are
filtered to `claude-<family>-<version>` shape — aggregator-only aliases
(`claude-3-haiku`, `~anthropic/claude-*-latest`, `:batch` variants) would
otherwise appear in `/model` and then 404. `claude-sonnet-4` passes that shape
test but is not a real API id, so it is denied explicitly.

A model newer than the pi release baked into the image still will not appear:
rebuild (`PI_VERSION=latest`) to pick up the catalogs. If no pi release has it
yet, add it to `FALLBACK_MODELS` in `index.ts` (cost/limits from Anthropic's
models overview). A fallback entry is only used when no catalog has that id,
and `loadModels` logs which fallbacks are in use. Once that log stops naming
an entry, delete it.

## Claude Code version gate

Anthropic gates new models on the Claude Code version auth2api impersonates.
Too old, and only the *new* model fails:

```
400 {"type":"error","error":{"type":"invalid_request_error",
  "message":"Claude Code 2.1.88 does not support this model; version 2.1.280
  or newer is required...","details":{"error_code":"claude_code_version_too_old"}}}
```

auth2api's built-in default is `2.1.88`, so `scripts/start-auth2api.sh` pins
`cloaking.cli-version` in the generated `config.yaml` instead. Override with
`AUTH2API_CLI_VERSION`; use a version that really shipped, since the value also
feeds the billing-header fingerprint. The config is written at boot, so an
already-running container needs a restart to pick up a change.

Not fixed here: auth2api also hardcodes `X-Stainless-Package-Version: 0.74.0`,
the SDK version matching CLI 2.1.88. It is not part of the gate, and the real
CLI ships as a native binary, so the version a given release bundles cannot be
read off npm — guessing it would make the fingerprint worse, not better.

## Usage status bar

Polls `api.anthropic.com/api/oauth/usage` (harshly rate-limited — cached
for 5 min) and renders two progress bars in the status slot:

```
5h ████████████░░ 27%(3h30m) | 7d ████████████████ 3%
```

Full blocks = remaining capacity; dotted = used. Adapts to terminal width
via `process.stdout.columns`. Only shown while the `anthropic-oauth`
provider is active.

## Logs

All extension output goes to `~/.pi/agent/auth2api/extension.log` — never
to stderr/stdout, which would corrupt pi's TUI.

## Config

| Env var | Default | Purpose |
|---------|---------|---------|
| `AUTH2API_URL` | `http://127.0.0.1:8317` | Proxy endpoint |
| `AUTH2API_KEY` | `pa-anthropic-oauth-local` | Key pi sends to auth2api |
| `AUTH2API_CLI_VERSION` | `2.1.280` | Claude Code version impersonated (model version gate) |

## Updating auth2api

The Dockerfile clones from GitHub at build time. To pick up upstream
cloaking fixes, rebuild the image (`--no-cache` if the clone layer is
cached). The patch script is idempotent and tolerates upstream changes to
the target line.
