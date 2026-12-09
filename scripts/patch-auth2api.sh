#!/usr/bin/env bash
set -euo pipefail

# Two patches to auth2api's TypeScript source, applied before `npm run build`:
#
#   1. cloaking.ts -- relocate third-party system prompts into the first user
#      message. Without this, Anthropic rejects OAuth requests with a 400
#      ("Third-party apps now draw from your extra usage").
#   2. accounts/manager.ts -- survive a refresh token that another pa container
#      rotated away. See the comments in the second patch block.
#   3. utils/http.ts -- on upstream 401 ("OAuth access token has been revoked"),
#      adopt the token another container rotated onto disk before refreshing.
#
# Written with node, not python3. Nothing here is python-specific -- it is a
# string replace with a regex fallback -- and the image has no Python of its own:
# `python3` was only ever present as an undeclared transitive dependency of
# NodeSource's `nodejs` package (`apt-cache depends nodejs` -> `Depends: python3`,
# marked auto). Relying on that made the build hostage to a packaging decision
# nobody here controls, in an image whose whole premise is "no language runtimes
# unless mise installs them". Node is guaranteed present at this build step.
#
# Uses the same `node - "$FILE" <<'PATCH'` idiom as install-pi.sh, which patches
# pi's dist the same way.

CLOAKING="$1/src/upstream/cloaking.ts"
[ -f "$CLOAKING" ] || { echo "cloaking.ts not found" >&2; exit 1; }

node - "$CLOAKING" <<'PATCH'
const fs = require("fs");

const path = process.argv[2];
const src = fs.readFileSync(path, "utf8");

const old =
  "  // Reassemble: billing header (pos 0), prefix (pos 1), then the rest\n" +
  "  body.system = [billingBlock, prefixBlock, ...remaining];";

// Backslashes are doubled so the GENERATED TypeScript contains the escape
// sequence "\n\n", not a literal newline -- same as the python heredoc did.
const replacement = `  body.system = [billingBlock, prefixBlock];

  if (remaining.length > 0 && Array.isArray(body.messages)) {
    const firstUser = body.messages.find((m: any) => m.role === "user");
    if (firstUser) {
      const movedText = remaining
        .map((e: any) => (typeof e === "string" ? e : (e.text ?? "")))
        .filter((t: string) => t.length > 0)
        .join("\\n\\n");
      if (movedText.length > 0) {
        if (typeof firstUser.content === "string") {
          firstUser.content = movedText + "\\n\\n" + firstUser.content;
        } else if (Array.isArray(firstUser.content)) {
          firstUser.content.unshift({ type: "text", text: movedText });
        }
      }
    }
  }`;

// Fallback for when upstream reworded the comment but kept the statement.
// [\s\S] is JS's DOTALL; the quantifier is lazy so it stops at the first match.
const loose =
  /  \/\/ Reassemble:[\s\S]*?\n  body\.system = \[billingBlock, prefixBlock, \.\.\.remaining\];/;

let out;
if (src.includes(old)) {
  out = src.replace(old, () => replacement);
} else if (loose.test(src)) {
  out = src.replace(loose, () => replacement);
} else {
  console.error("target line not found");
  process.exit(1);
}

fs.writeFileSync(path, out);
console.log("patched cloaking.ts");
PATCH

# ---------------------------------------------------------------------------
# accounts/manager.ts
#
# THE BUG (observed): after a few hours, pi starts failing every request with
#   503 {"error":{"message":"Configured account requires re-authentication"}}
# and restarting pa fixes it instantly, without logging in again.
#
# WHY: ~/.pi/agent/auth2api is a HOST mount (crun.d/pa), shared by every pa
# container, but each container runs its OWN auth2api with its own in-memory
# copy of the token and its own 60s refresh timer. Anthropic rotates the
# refresh token on every use and invalidates the previous one, so as soon as
# one container refreshes, every other container is holding a dead refresh
# token. Their next refresh gets 400 invalid_grant, which auth2api treats as an
# account-level "auth" failure -> cooldown. With one account, an account in
# cooldown means getNextAccount() returns nothing at all, which is exactly the
# 503 above. The 60s timer then retries the same dead token and re-arms the
# cooldown forever -- hence "only a restart fixes it", because a restart loads
# the winner's freshly rotated token from the shared dir.
#
# THE FIX, two independent halves:
#   1. refreshAll() reconciles from disk first. reload() already exists and
#      already adopts a rotated token + clears the failure state; calling it
#      means a container picks up the winner's token instead of refreshing a
#      dead one, and then has nothing to refresh.
#   2. A failed refresh no longer cools down an account whose ACCESS token is
#      still valid. Those are different things: the access token works for
#      hours after the refresh token rotates away, and refusing to serve with
#      it was what turned a background bookkeeping failure into a dead session.
#
# Not done: a cross-container refresh lock. With (1) both instances have to
# fire their 60s timers within the same ~1s window to collide at all, and with
# (2) the loser now costs one log line instead of the session.

MANAGER="$1/src/accounts/manager.ts"
[ -f "$MANAGER" ] || { echo "accounts/manager.ts not found" >&2; exit 1; }

node - "$MANAGER" <<'PATCH'
const fs = require("fs");

const path = process.argv[2];
let src = fs.readFileSync(path, "utf8");

// Single-quoted lines joined with \n: the TypeScript being matched and emitted
// is full of backticks and ${...}, which a JS template literal here would try
// to interpolate.
const L = (...lines) => lines.join("\n");

function patch(label, needle, replacement, loose) {
  if (src.includes(needle)) {
    src = src.replace(needle, () => replacement);
  } else if (loose && loose.test(src)) {
    src = src.replace(loose, () => replacement);
  } else {
    console.error(`manager.ts: could not find target for "${label}"`);
    process.exit(1);
  }
}

// 1. Reconcile with the shared auth dir before deciding to refresh.
patch(
  "refreshAll reload",
  L(
    '    this.refreshing = true;',
    '    try {',
    '      const now = Date.now();',
  ),
  L(
    '    this.refreshing = true;',
    '    try {',
    '      // pa: the auth dir is a host mount shared by every concurrent pa',
    '      // container, each running its own auth2api with its own copy of the',
    '      // token. Anthropic rotates the refresh token on every use, so the',
    '      // second instance to refresh presents an already-consumed token and',
    '      // gets 400 invalid_grant. Re-read disk first: reload() adopts the',
    '      // token another instance just rotated (and clears the failure state',
    '      // that instance left behind), after which shouldRefresh() sees the',
    '      // fresh expiry and this cycle correctly does nothing.',
    '      await this.reload();',
    '      const now = Date.now();',
  ),
  /this\.refreshing = true;\s*\n\s*try \{\s*\n\s*const now = Date\.now\(\);/,
);

// 2. A refresh failure must not take the account out of service while its
//    access token is still good.
patch(
  "refresh failure cooldown",
  L(
    '      } else {',
    '        this.recordFailure(acct.token.email, "auth", err.message);',
    '        console.error(',
    '          `[${this.provider}] token refresh failed for ${acct.token.email}: ${err.message}`,',
    '        );',
    '      }',
  ),
  L(
    '      } else {',
    '        // pa: a failed REFRESH does not mean the account cannot serve',
    '        // requests. Cooling it down here made getNextAccount() return no',
    '        // account at all, so every request 503\'d with "Configured account',
    '        // requires re-authentication" while a perfectly good access token',
    '        // sat unused -- and the 60s refresh cycle re-armed the cooldown',
    '        // forever, so only a restart cleared it. Cool down only once the',
    '        // access token itself has expired.',
    '        const accessTokenValid =',
    '          new Date(acct.token.expiresAt).getTime() > Date.now();',
    '        if (accessTokenValid) {',
    '          // Recorded, but no failureCount bump: the backoff ladder is for',
    '          // accounts that cannot serve, and this one still can.',
    '          acct.totalFailures++;',
    '          acct.lastFailureAt = new Date().toISOString();',
    '          acct.lastError = `auth (refresh only, access token still valid): ${err.message}`;',
    '        } else {',
    '          this.recordFailure(acct.token.email, "auth", err.message);',
    '        }',
    '        console.error(',
    '          `[${this.provider}] token refresh failed for ${acct.token.email}: ${err.message}`,',
    '        );',
    '      }',
  ),
);

// 3. reload() now runs every 60s, so only log it when something changed --
//    otherwise it appends 1440 no-op lines a day to a log file that is shared
//    by every container and never rotated.
patch(
  "reload log noise",
  L(
    '    console.log(',
    '      `[${this.provider}] reload: +${stats.added.length} added, ${stats.updated.length} updated, ${stats.unchanged.length} unchanged`,',
    '    );',
  ),
  L(
    '    if (stats.added.length > 0 || stats.updated.length > 0) {',
    '      console.log(',
    '        `[${this.provider}] reload: +${stats.added.length} added, ${stats.updated.length} updated, ${stats.unchanged.length} unchanged`,',
    '      );',
    '    }',
  ),
);

// 4. Helper for the utils/http.ts patch below: has the in-memory token for
//    this account changed since a request was sent with `accessToken`?
patch(
  "hasNewerAccessToken",
  '  refreshAccount(email: string): Promise<boolean> {',
  L(
    '  // pa: used by proxyWithRetry on 401 to tell whether reload() adopted a',
    '  // token another pa container rotated onto the shared auth dir.',
    '  hasNewerAccessToken(email: string, accessToken: string): boolean {',
    '    const acct = this.accounts.get(email);',
    '    return !!acct && acct.token.accessToken !== accessToken;',
    '  }',
    '',
    '  refreshAccount(email: string): Promise<boolean> {',
  ),
);

fs.writeFileSync(path, src);
console.log("patched accounts/manager.ts");
PATCH

# ---------------------------------------------------------------------------
# utils/http.ts
#
# THE BUG (observed): a request fails with
#   401 {"type":"error","error":{"type":"authentication_error",
#        "message":"OAuth access token has been revoked."}}
# and restarting pa fixes it without logging in again.
#
# WHY: same shared-token race as the manager.ts patch, one step further. When
# another pa container refreshes, Anthropic revokes the OLD ACCESS token too,
# not just the old refresh token. This container's in-memory access token is
# now dead. Upstream's 401 handler only knows one remedy -- refresh -- and that
# presents the equally dead refresh token (400 invalid_grant), so the 401 goes
# straight back to pi. The fresh token is sitting on disk the whole time; a
# restart works only because a new process reads it.
#
# THE FIX: on 401, reload() from the shared auth dir first and retry if it
# adopted a different access token (no refresh burned). Only if disk has
# nothing newer, refresh as before; if THAT fails, reload once more, since the
# winning container may have finished writing in the meantime. Each step runs
# at most once per account per request, so a genuinely revoked credential
# still surfaces as a 401 after one extra upstream call at most.

HTTP="$1/src/utils/http.ts"
[ -f "$HTTP" ] || { echo "utils/http.ts not found" >&2; exit 1; }

node - "$HTTP" <<'PATCH'
const fs = require("fs");

const path = process.argv[2];
let src = fs.readFileSync(path, "utf8");
const L = (...lines) => lines.join("\n");

const needle = L(
  '        if (!refreshedAccounts.has(account.token.email)) {',
  '          refreshedAccounts.add(account.token.email);',
  '          const refreshed = await manager.refreshAccount(account.token.email);',
  '          if (refreshed) {',
  '            attempt--;',
  '            continue;',
  '          }',
  '        }',
);
const replacement = L(
  '        // pa: first adopt a token another pa container rotated onto the',
  '        // shared auth dir (its refresh revoked our access token). See',
  '        // scripts/patch-auth2api.sh.',
  '        const email = account.token.email;',
  '        const usedAccessToken = account.token.accessToken;',
  '        if (!reloadedAccounts.has(email)) {',
  '          reloadedAccounts.add(email);',
  '          await manager.reload();',
  '          if (manager.hasNewerAccessToken(email, usedAccessToken)) {',
  '            console.log(`${tag} 401: adopted rotated token from disk for ${email}, retrying`);',
  '            attempt--;',
  '            continue;',
  '          }',
  '        }',
  '        if (!refreshedAccounts.has(email)) {',
  '          refreshedAccounts.add(email);',
  '          const refreshed = await manager.refreshAccount(email);',
  '          if (refreshed) {',
  '            attempt--;',
  '            continue;',
  '          }',
  '          // pa: refresh lost the race -- the winner may have written by now.',
  '          await manager.reload();',
  '          if (manager.hasNewerAccessToken(email, usedAccessToken)) {',
  '            console.log(`${tag} 401: adopted rotated token from disk for ${email} after failed refresh, retrying`);',
  '            attempt--;',
  '            continue;',
  '          }',
  '        }',
);
const declNeedle = '  const refreshedAccounts = new Set<string>();';

if (!src.includes(needle) || !src.includes(declNeedle)) {
  console.error('utils/http.ts: could not find 401 refresh block');
  process.exit(1);
}
src = src
  .replace(declNeedle, () => declNeedle + '\n  const reloadedAccounts = new Set<string>(); // pa')
  .replace(needle, () => replacement);

fs.writeFileSync(path, src);
console.log("patched utils/http.ts");
PATCH
