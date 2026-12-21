import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type {
  ExtensionAPI,
  OAuthCredentials,
  OAuthLoginCallbacks,
  ProviderModelConfig,
} from "@earendil-works/pi-coding-agent";

const AUTH_URL = "https://claude.ai/oauth/authorize";
const TOKEN_URL = "https://api.anthropic.com/v1/oauth/token";
const CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const REDIRECT_URI_AUTO = "http://localhost:54545/callback";
const REDIRECT_URI_MANUAL = "https://console.anthropic.com/oauth/code/callback";
const SCOPE = "org:create_api_key user:profile user:inference";
const CALLBACK_PORT = 54545;

const HOME = process.env.HOME || "/home/agent";
const AUTH_DIR = path.join(HOME, ".pi", "agent", "auth2api");
const CONFIG_PATH = path.join(AUTH_DIR, "config.yaml");
const AUTH2API_KEY = process.env.AUTH2API_KEY || "pa-anthropic-oauth-local";

function log(msg: string): void {
  try {
    fs.appendFileSync(
      path.join(AUTH_DIR, "extension.log"),
      `[${new Date().toISOString()}] ${msg}\n`,
    );
  } catch {}
}

interface PKCECodes {
  verifier: string;
  challenge: string;
}

async function generatePKCE(): Promise<PKCECodes> {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  const verifier = Buffer.from(array).toString("base64url");
  const hash = crypto.createHash("sha256").update(verifier).digest();
  const challenge = Buffer.from(hash).toString("base64url");
  return { verifier, challenge };
}

function startCallbackServer(): Promise<{ code: string; state: string }> {
  return new Promise((resolve, reject) => {
    // Closes the server and the 5-minute timer together, so neither outlives a
    // finished login.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      clearTimeout(timer);
      server.close();
    };
    const server = http
      .createServer((req, res) => {
        const url = new URL(req.url!, `http://localhost:${CALLBACK_PORT}`);
        if (url.pathname === "/callback") {
          const code = url.searchParams.get("code");
          const state = url.searchParams.get("state");
          const error = url.searchParams.get("error");
          res.writeHead(200, { "Content-Type": "text/html" });
          res.end(
            `<html><body><h2>${error ? "Login failed" : "Login successful!"}</h2>` +
              `<p>${error ? "Error: " + error : "You can close this window."}</p></body></html>`,
          );
          finish();
          if (error) reject(new Error(`OAuth error: ${error}`));
          else if (code && state) resolve({ code, state });
          else reject(new Error("Missing code or state in callback"));
        } else {
          // Anything else (a browser's /favicon.ico, a stray probe) is not the
          // callback. It used to close the server and reject, aborting a login
          // whose real callback had not arrived yet.
          res.writeHead(404).end();
        }
      })
      .listen(CALLBACK_PORT, "127.0.0.1");
    timer = setTimeout(() => {
      server.close();
      reject(new Error("OAuth callback timed out (5 min)"));
    }, 5 * 60 * 1000);
  });
}

const FETCH_TIMEOUT_MS = 15_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface RawTokenData {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  account?: { email_address: string; uuid: string };
}

async function exchangeCode(
  code: string,
  state: string,
  verifier: string,
  redirectUri: string,
): Promise<RawTokenData> {
  const resp = await fetchWithTimeout(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: CLIENT_ID,
      code,
      state,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }),
  });
  if (!resp.ok) {
    throw new Error(`Token exchange failed (${resp.status}): ${await resp.text()}`);
  }
  return resp.json() as Promise<RawTokenData>;
}

// NOTE: there is deliberately no refreshTokens() here any more. Refreshing
// against Anthropic from this extension raced auth2api and produced
// `invalid_grant` -- see refreshAnthropicToken below. auth2api owns refresh.

function saveTokenFile(data: RawTokenData): void {
  fs.mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });
  const email = data.account?.email_address || "unknown";
  const sanitized = email.replace(/[^a-zA-Z0-9@._-]/g, "_").replace(/\.\./g, "_");
  const filename = `claude-${sanitized}.json`;
  const storage = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    email,
    type: "claude",
    expired: new Date(Date.now() + data.expires_in * 1000).toISOString(),
    account_uuid: data.account?.uuid || "",
    last_refresh: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(AUTH_DIR, filename), JSON.stringify(storage, null, 2), {
    mode: 0o600,
  });
  log(`Saved token for ${email}`);
}

async function loginAnthropic(
  callbacks: OAuthLoginCallbacks,
): Promise<OAuthCredentials> {
  const { verifier, challenge } = await generatePKCE();
  const state = verifier;

  const method = await callbacks.onSelect({
    message: "Login method:",
    options: [
      { id: "manual", label: "Manual (paste authorization code)" },
      { id: "browser", label: "Auto-capture callback (needs port 54545 forwarding)" },
    ],
  });

  const redirectUri = method === "browser" ? REDIRECT_URI_AUTO : REDIRECT_URI_MANUAL;

  const params = new URLSearchParams({
    code: "true",
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  const scopeEncoded = SCOPE.split(" ")
    .map((s) => encodeURIComponent(s).replace(/%3A/g, ":"))
    .join("+");
  const authUrl = `${AUTH_URL}?${params.toString()}&scope=${scopeEncoded}`;

  let code: string;
  let returnedState: string;

  if (method === "browser") {
    const callbackPromise = startCallbackServer();
    callbacks.onAuth({ url: authUrl });
    const result = await callbackPromise;
    code = result.code;
    returnedState = result.state;
  } else {
    callbacks.onAuth({ url: authUrl });
    const input = await callbacks.onPrompt({
      message: "Paste the authorization code (code#state or full URL):",
    });
    const trimmed = input.trim();
    if (!trimmed) throw new Error("No authorization code provided");

    if (trimmed.includes("#")) {
      const [codePart, statePart] = trimmed.split("#");
      code = codePart!;
      returnedState = statePart ?? state;
    } else if (trimmed.startsWith("http")) {
      const url = new URL(trimmed);
      code = url.searchParams.get("code")!;
      returnedState = url.searchParams.get("state") ?? state;
    } else {
      code = trimmed;
      returnedState = state;
    }
    if (!code) throw new Error("No authorization code found in the input");
  }

  if (returnedState !== state) {
    throw new Error("OAuth state mismatch — possible CSRF attack");
  }

  const data = await exchangeCode(code, state, verifier, redirectUri);
  saveTokenFile(data);
  log("Token saved");

  return {
    refresh: data.refresh_token,
    access: data.access_token,
    expires: Date.now() + data.expires_in * 1000,
  };
}

/**
 * How long to push pi's expiry out each time it asks. pi then "refreshes"
 * twice a day, which costs one local file read and keeps auth.json roughly in
 * step with the token file without ever touching the network.
 */
const REFRESH_STUB_TTL_MS = 12 * 60 * 60 * 1000;

/**
 * Deliberately does NOT refresh against Anthropic.
 *
 * WHY: auth2api holds the same credential and refreshes it on its own schedule.
 * Anthropic ROTATES the refresh token on every use and invalidates the previous
 * one (auth2api's own refresh-errors.js handles `refresh_token_reused` and
 * `refresh_token_invalidated`), so two independent refreshers cannot coexist --
 * whichever goes second presents a dead token. Observed exactly that:
 *
 *   04:25, 04:47, 08:25  auth2api refreshed (3 rotations)
 *   ~08:3x               pi refreshed from its 00:47 copy
 *                        -> 400 invalid_grant, "Refresh token not found or invalid"
 *
 * pi has no reason to refresh anyway: it authenticates to the LOCAL proxy with
 * a static key (`getApiKey: () => AUTH2API_KEY`), so the access token stored
 * here is never sent to Anthropic. Refreshing it was pure downside -- work that
 * could only ever fail, and taking the session with it when it did.
 *
 * Instead: re-read whatever is on disk (a login writes it) and push the expiry
 * out so pi stops asking. auth2api owns the real refresh.
 *
 * TRADEOFF, accepted deliberately: pi can no longer detect a genuinely dead
 * credential. If auth2api's own refresh chain breaks, requests fail with 401
 * from the proxy rather than a clean "please log in" -- at which point, log in
 * again.
 */
async function refreshAnthropicToken(
  credentials: OAuthCredentials,
): Promise<OAuthCredentials> {
  const latest = readLatestTokenFile();
  return {
    refresh: latest?.refresh_token ?? credentials.refresh,
    access: latest?.access_token ?? credentials.access,
    expires: Date.now() + REFRESH_STUB_TTL_MS,
  };
}

function getBaseUrl(): string {
  return process.env.AUTH2API_URL || "http://127.0.0.1:8317";
}

/**
 * Model catalogs shipped with pi (one JSON per provider, refreshed on every pi
 * release). `anthropic.json` is authoritative for the direct Anthropic API, but
 * it is not always the first list to learn about a new model -- the aggregator
 * catalogs (openrouter, vercel-ai-gateway, github-copilot, cloudflare,
 * opencode) carry the same models under their own ids, and in practice one of
 * them lands a release ahead. So instead of reading anthropic.json alone we
 * union every catalog's `anthropic-messages` section, mapping ids back to
 * Anthropic API form -- `anthropic/claude-opus-5.5` -> `claude-opus-5-5`.
 *
 * anthropic.json is merged FIRST, so wherever catalogs disagree about cost or
 * limits, its numbers win; the others only ever contribute models it lacks.
 */
const CATALOG_DIR = path.join(
  "/usr/lib/node_modules/@earendil-works/pi-coding-agent",
  "node_modules/@earendil-works/pi-ai/dist/providers/data",
);
const PRIMARY_CATALOG = "anthropic.json";

/**
 * Anthropic API model ids: family + version, optionally dated.
 * Deliberately strict -- everything reaching this provider is sent verbatim to
 * api.anthropic.com, so an id shaped like an aggregator alias (`claude-3-haiku`,
 * `~anthropic/claude-opus-latest`) is worse than a missing entry: it shows up in
 * /model and then 404s.
 */
const ANTHROPIC_ID = /^claude-(opus|sonnet|haiku|fable)-\d[\d-]*$/;

/**
 * Ids that pass the shape test but the API does not accept. Aggregators list
 * Sonnet 4 unversioned; Anthropic only takes `claude-sonnet-4-0` or the dated
 * id. Add to this set rather than tightening the regex -- requiring two version
 * groups would also drop legitimate ids like `claude-opus-5`.
 */
const NOT_ON_ANTHROPIC = new Set(["claude-sonnet-4"]);

/**
 * Models the API serves but no bundled catalog lists yet. Used ONLY when no
 * catalog has the id, so pi's own entry takes over once a release ships it --
 * delete an entry here once `loadModels` stops logging it as a fallback.
 * Figures from platform.claude.com/docs/en/models/overview; cache rates assume
 * the usual 0.05x read / 1.25x 5m-write of base input.
 */
const FALLBACK_MODELS: ProviderModelConfig[] = [
  {
    id: "claude-opus-5-6", // live-checked against the API 2026-12-21
    name: "Claude Opus 5.6",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    contextWindow: 1_000_000,
    maxTokens: 128_000,
  },
];

interface CatalogModel {
  id?: string;
  name?: string;
  reasoning?: boolean;
  input?: string[];
  cost?: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow?: number;
  maxTokens?: number;
}

/** Catalog id -> Anthropic API id, or null if it is not one we can send. */
function toAnthropicId(raw: string): string | null {
  if (raw.includes(":")) return null; // ":batch" and other endpoint variants
  let id = raw.replace(/^~/, ""); // vercel-ai-gateway alias marker
  const slash = id.indexOf("/");
  if (slash >= 0) {
    if (!id.slice(0, slash).startsWith("anthropic")) return null; // other vendors
    id = id.slice(slash + 1);
  }
  id = id.replace(/\./g, "-"); // claude-opus-5.5 -> claude-opus-5-5
  if (!ANTHROPIC_ID.test(id) || NOT_ON_ANTHROPIC.has(id)) return null;
  return id;
}

function readCatalog(file: string): Record<string, CatalogModel> {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, file), "utf8")) as {
      "anthropic-messages"?: Record<string, CatalogModel>;
    };
    return parsed["anthropic-messages"] ?? {};
  } catch {
    return {}; // not every file in the dir is a catalog we can parse
  }
}

function loadModels(): ProviderModelConfig[] {
  let files: string[];
  try {
    files = fs.readdirSync(CATALOG_DIR).filter((f) => f.endsWith(".json"));
  } catch {
    log(`Model catalogs not readable at ${CATALOG_DIR}`);
    return [];
  }
  files.sort((a, b) => Number(b === PRIMARY_CATALOG) - Number(a === PRIMARY_CATALOG));

  const byId = new Map<string, ProviderModelConfig>();
  const borrowed: string[] = [];

  for (const file of files) {
    for (const [key, m] of Object.entries(readCatalog(file))) {
      const id = toAnthropicId(m.id ?? key);
      if (!id || byId.has(id)) continue;
      // Cost/limits drive pi's accounting and context handling. A catalog entry
      // without them is unusable, and guessing would misreport spend.
      if (!m.cost || !m.contextWindow || !m.maxTokens) continue;
      byId.set(id, {
        id,
        // Aggregators prefix the vendor: "Anthropic: Claude Opus 5.5".
        name: (m.name ?? id).replace(/^Anthropic:\s*/, ""),
        reasoning: m.reasoning ?? false,
        // ProviderModelConfig only knows these two; catalogs also list "file".
        input: (m.input ?? ["text"]).filter((i) => i === "text" || i === "image"),
        cost: m.cost,
        contextWindow: m.contextWindow,
        maxTokens: m.maxTokens,
      });
      if (file !== PRIMARY_CATALOG) borrowed.push(`${id} (${file})`);
    }
  }

  const fallbacks: string[] = [];
  for (const m of FALLBACK_MODELS) {
    if (byId.has(m.id)) continue;
    byId.set(m.id, m);
    fallbacks.push(m.id);
  }

  const models = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  log(
    `Loaded ${models.length} models from ${files.length} catalogs` +
      (borrowed.length ? `; not in ${PRIMARY_CATALOG}: ${borrowed.join(", ")}` : "") +
      (fallbacks.length ? `; from FALLBACK_MODELS: ${fallbacks.join(", ")}` : ""),
  );
  return models;
}

const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const USAGE_TTL_MS = 5 * 60 * 1000;
const USAGE_CACHE_PATH = path.join(AUTH_DIR, "usage-cache.json");

interface UsageData {
  five_hour_pct: number | null;
  five_hour_resets_at: string | null;
  seven_day_pct: number | null;
  seven_day_resets_at: string | null;
  fetched_at: number;
}

function readCachedUsage(): UsageData | null {
  try {
    return JSON.parse(fs.readFileSync(USAGE_CACHE_PATH, "utf8")) as UsageData;
  } catch {
    return null;
  }
}

function writeCachedUsage(data: UsageData): void {
  try {
    fs.writeFileSync(USAGE_CACHE_PATH, JSON.stringify(data), { mode: 0o600 });
  } catch {}
}

interface StoredToken {
  access_token?: string;
  refresh_token?: string;
}

/** Most recently written claude-*.json, or null if none is readable. */
function readLatestTokenFile(): StoredToken | null {
  try {
    const files = fs
      .readdirSync(AUTH_DIR)
      .filter((f) => f.startsWith("claude-") && f.endsWith(".json"))
      .map((f) => ({ name: f, mtime: fs.statSync(path.join(AUTH_DIR, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (files.length === 0) return null;
    const raw = fs.readFileSync(path.join(AUTH_DIR, files[0]!.name), "utf8");
    return JSON.parse(raw) as StoredToken;
  } catch {
    return null;
  }
}

function getLatestAccessToken(): string | null {
  return readLatestTokenFile()?.access_token ?? null;
}

async function fetchUsage(token: string): Promise<UsageData | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const resp = await fetch(USAGE_URL, {
        headers: {
          Authorization: `Bearer ${token}`,
          "anthropic-beta": "oauth-2025-04-20",
          "Content-Type": "application/json",
        },
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      const body = (await resp.json()) as {
        five_hour?: { utilization?: number; resets_at?: string };
        seven_day?: { utilization?: number; resets_at?: string };
      };
      const data: UsageData = {
        five_hour_pct: body.five_hour?.utilization ?? null,
        five_hour_resets_at: body.five_hour?.resets_at ?? null,
        seven_day_pct: body.seven_day?.utilization ?? null,
        seven_day_resets_at: body.seven_day?.resets_at ?? null,
        fetched_at: Date.now(),
      };
      writeCachedUsage(data);
      return data;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

function formatRemaining(resetsAt: string | null): string {
  if (!resetsAt) return "";
  const target = new Date(resetsAt).getTime();
  const diff = target - Date.now();
  if (diff < 0) return "due";
  const h = Math.floor(diff / 3_600_000);
  const m = Math.floor((diff % 3_600_000) / 60_000);
  return `${h}h${m.toString().padStart(2, "0")}m`;
}

// Two states only. The eighth-width partials (▉▊▋▌▍▎▏) are left-aligned
// glyphs narrower than the cell they sit in, so a partially filled cell renders
// as a sliver with visible gaps either side of it -- the bar looks broken rather
// than partly full. Rounding to whole cells costs at most half a cell of
// precision on a percentage that is already rounded for display.
const BAR_FULL = "█";
const BAR_EMPTY = "░";

function buildBar(filled: number, cells: number): string {
  if (cells < 1) return "";
  // `filled` derives from a utilization figure in the usage API's JSON, so a
  // non-numeric value is reachable. Treat it as empty: the old eighth-block
  // version indexed past the end of its lookup string and concatenated the
  // literal "undefined" into the status line once per cell.
  const clamped = Number.isFinite(filled) ? Math.max(0, Math.min(1, filled)) : 0;
  const full = Math.round(clamped * cells);
  return BAR_FULL.repeat(full) + BAR_EMPTY.repeat(cells - full);
}

function formatUsageStatus(data: UsageData, maxWidth: number, theme: any): string {
  const p5 = data.five_hour_pct;
  const p7 = data.seven_day_pct;
  if (p5 === null && p7 === null) return "";

  const lbl5 = "5h ";
  const pct5 = p5 !== null ? ` ${Math.round(p5)}%${formatRemaining(data.five_hour_resets_at) ? `(${formatRemaining(data.five_hour_resets_at)})` : ""}` : " --";
  const sep = " | ";
  const lbl7 = "7d ";
  const pct7 = p7 !== null ? ` ${Math.round(p7)}%` : " --";

  const staleTag = Date.now() - data.fetched_at > USAGE_TTL_MS ? " [stale]" : "";

  const fixedWidth =
    visibleWidth(lbl5) + visibleWidth(pct5) + visibleWidth(sep) +
    visibleWidth(lbl7) + visibleWidth(pct7) + visibleWidth(staleTag);
  const barTotal = Math.max(0, maxWidth - fixedWidth);
  const bar5 = Math.max(3, Math.floor(barTotal * 0.6));
  const bar7 = Math.max(3, Math.floor(barTotal * 0.4));

  const rem5 = p5 !== null ? (100 - p5) / 100 : 0;
  const rem7 = p7 !== null ? (100 - p7) / 100 : 0;

  const bar5Str = theme.fg("success", buildBar(rem5, bar5));
  const bar7Str = theme.fg("accent", buildBar(rem7, bar7));

  const line =
    `${lbl5}${bar5Str}${theme.fg("dim", pct5)}${theme.fg("dim", sep)}` +
    `${lbl7}${bar7Str}${theme.fg("dim", pct7)}` +
    `${staleTag ? theme.fg("warning", staleTag) : ""}`;
  return truncateToWidth(line, maxWidth);
}

let usageData: UsageData | null = null;
let lastStatus: string | undefined = undefined;

// Every `ctx.ui` access here can throw, not just setStatus. After session
// replacement (/resume, /new, /fork) the captured ctx is stale and the `ui`
// GETTER itself throws "This extension ctx is stale...". The old code guarded
// the two setStatus calls but read `ctx.ui.theme` bare, so that read was the
// one that escaped -- from a setInterval callback, where nothing catches it, so
// it reached the process as an uncaughtException and killed pi.
//
// The real fix is not running against a stale ctx at all (see stopUsagePoller /
// session_shutdown below). This wrapper is the backstop for the race where a
// timer fires between replacement and teardown.
function updateUsageStatus(ctx: any): void {
  try {
    if (!usageData) {
      if (lastStatus !== undefined) {
        ctx.ui.setStatus("anthropic-oauth-usage", undefined);
        lastStatus = undefined;
      }
      return;
    }
    const termWidth = process.stdout.columns || 80;
    const status = formatUsageStatus(usageData, termWidth, ctx.ui.theme);
    if (status === lastStatus) return;
    lastStatus = status;
    ctx.ui.setStatus("anthropic-oauth-usage", status || undefined);
  } catch {
    // Stale ctx or no UI attached. Drop the cached render so the next live ctx
    // repaints instead of being skipped by the `status === lastStatus` check.
    lastStatus = undefined;
  }
}

// Module-scoped so session_shutdown can stop the timer started by a previous
// session_start. `pollTimer` used to be a local inside startUsagePoller: it was
// assigned and then never readable again, so every session_start added another
// 60s interval holding another dead ctx, and none were ever cleared.
let pollTimer: ReturnType<typeof setInterval> | undefined;

function stopUsagePoller(ctx?: any): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }
  (startUsagePoller as any).setActive = undefined;
  (startUsagePoller as any).refresh = undefined;
  // Clear the cached render, or the replacement session inherits a status line
  // that `status === lastStatus` then refuses to repaint.
  lastStatus = undefined;
  usageData = null;
  try { ctx?.ui?.setStatus?.("anthropic-oauth-usage", undefined); } catch {}
}

function startUsagePoller(pi: ExtensionAPI, ctx: any): void {
  // Idempotent: never leave a previous session's interval running.
  stopUsagePoller();
  let active = ctx.model?.provider === "anthropic-oauth";

  async function poll(): Promise<void> {
    const cached = readCachedUsage();
    if (cached) usageData = cached;

    const cacheAge = cached ? Date.now() - cached.fetched_at : Infinity;
    if (cacheAge > USAGE_TTL_MS) {
      const token = getLatestAccessToken();
      if (token) {
        const fresh = await fetchUsage(token);
        if (fresh) usageData = fresh;
      }
    }

    // The timer is unref'd and cleared on shutdown, but a poll already in
    // flight can land after replacement. Bail rather than touch a dead ctx.
    if (!pollTimer) return;

    if (active && usageData) {
      updateUsageStatus(ctx);
    } else {
      try { ctx.ui.setStatus("anthropic-oauth-usage", undefined); } catch {}
    }
  }

  function refresh(): void {
    lastStatus = undefined;
    if (active && usageData) updateUsageStatus(ctx);
  }

  (startUsagePoller as any).setActive = (val: boolean) => {
    active = val;
    if (val) {
      poll();
    } else {
      try { ctx.ui.setStatus("anthropic-oauth-usage", undefined); } catch {}
    }
  };
  (startUsagePoller as any).refresh = refresh;

  pollTimer = setInterval(poll, 60_000);
  pollTimer.unref?.();
  poll();
}

export default function (pi: ExtensionAPI) {
  const models = loadModels();

  pi.registerProvider("anthropic-oauth", {
    name: "Anthropic (OAuth via auth2api)",
    baseUrl: getBaseUrl(),
    apiKey: AUTH2API_KEY,
    api: "anthropic-messages",
    models,
    oauth: {
      name: "Claude (Pro/Max)",
      login: loginAnthropic,
      refreshToken: refreshAnthropicToken,
      getApiKey: () => AUTH2API_KEY,
    },
  });

  // Fires again on every /resume, /new and /fork with a FRESH ctx. Restart the
  // poller so it binds the live ctx instead of the replaced one.
  pi.on("session_start", async (_event, ctx) => {
    startUsagePoller(pi, ctx);
  });

  // Documented requirement for anything started from session_start:
  // "Register an idempotent session_shutdown handler to close any
  // session-scoped resources you start." Without this the 60s interval
  // outlived the session and fired against a stale ctx.
  pi.on("session_shutdown", async (_event, ctx) => {
    stopUsagePoller(ctx);
    process.stdout.removeListener("resize", onResize);
  });

  pi.on("model_select", async (event, ctx) => {
    const isActive = event.model.provider === "anthropic-oauth";
    (startUsagePoller as any).setActive?.(isActive);
  });

  // pi re-instantiates extensions on every session replacement, so this default
  // export runs again per /resume. Registering an anonymous listener each time
  // leaked one stdout "resize" listener per resume (eventually tripping
  // MaxListenersExceededWarning). Named + removed on shutdown so it is 1:1 with
  // the session that registered it.
  process.stdout.on("resize", onResize);
}

function onResize(): void {
  (startUsagePoller as any).refresh?.();
}
