/**
 * _shared/cloak.ts — spawning the CloakBrowser binary.
 *
 * Shared by pa-cloakbrowser (which is a thin tool around it) and
 * pa-yousoro-browse (which ESCALATES to it when its own fetch comes back
 * blocked). One copy, so the flags that make the binary work in a container do
 * not drift between the two callers.
 *
 * WHY ESCALATION LIVES IN CODE AND NOT ONLY IN A PROMPT
 * Agents were observed reaching for cloak_browse only when a human named it: a
 * blocked yousoro_browse result said `Blocked: true` and nothing else, so the
 * model reported failure to the user instead of trying the tool that exists
 * precisely for this. Guidance in a system prompt is far away from that moment;
 * the code path is not.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type Chromium,
	looksBlocked,
	looksChallenge,
	visibleText,
	waitOutChallenge,
} from "./stealth.ts";

export const CLOAKBROWSER_BINARY = "/opt/cloakbrowser/cloakbrowser-bin";

export function cloakAvailable(): boolean {
	return existsSync(CLOAKBROWSER_BINARY);
}

export interface CloakResult {
	stdout: string;
	stderr: string;
	code: number;
}

export async function runCloak(args: string[], timeoutMs = 30000): Promise<CloakResult> {
	return new Promise((resolve, reject) => {
		const proc = spawn(CLOAKBROWSER_BINARY, args, { stdio: ["ignore", "pipe", "pipe"] });

		let stdout = "";
		let stderr = "";

		const timeout = setTimeout(() => {
			proc.kill("SIGKILL");
			reject(new Error(`CloakBrowser timed out after ${timeoutMs}ms`));
		}, timeoutMs);

		proc.stdout.on("data", (data) => {
			stdout += data.toString();
		});
		proc.stderr.on("data", (data) => {
			stderr += data.toString();
		});
		proc.on("close", (code) => {
			clearTimeout(timeout);
			resolve({ stdout, stderr, code: code ?? 0 });
		});
		proc.on("error", (err) => {
			clearTimeout(timeout);
			reject(err);
		});
	});
}

export interface CloakFetchOptions {
	url: string;
	humanize?: boolean;
	fingerprint?: string;
	timeoutMs?: number;
}

/**
 * The argv for a `--dump-dom` fetch. Flags are the ones known to work headless
 * in a container; `--humanize` is what defeats behaviour-scoring gates, so it is
 * on unless explicitly disabled. Exported so both callers -- and the selftest --
 * share ONE definition of that default.
 */
export function cloakDumpDomArgs(opts: CloakFetchOptions): string[] {
	const args = [
		"--headless",
		"--no-sandbox",
		"--disable-dev-shm-usage",
		"--disable-gpu",
		"--dump-dom",
		opts.url,
	];
	if (opts.humanize !== false) args.push("--humanize");
	if (opts.fingerprint) args.push(`--fingerprint=${opts.fingerprint}`);
	return args;
}

/** Fetch a page and return the serialised DOM. */
export async function cloakDumpDom(opts: CloakFetchOptions): Promise<string> {
	const args = cloakDumpDomArgs(opts);

	const { stdout, stderr, code } = await runCloak(args, opts.timeoutMs ?? 30000);
	if (code !== 0) {
		throw new Error(`CloakBrowser exited ${code}: ${(stderr || stdout).slice(0, 500)}`);
	}
	return stdout.trim();
}

/** `<title>` of a dumped document, for the visible-text block detection. */
export function titleOf(html: string): string {
	const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
	return m ? m[1].replace(/\s+/g, " ").trim() : "";
}

// ---------------------------------------------------------------------------
// Live CloakBrowser: the escalation tier AFTER --dump-dom
// ---------------------------------------------------------------------------
//
// WHY --dump-dom IS NOT ENOUGH
// --dump-dom serialises the document at its first load event and exits. A
// Cloudflare challenge page IS a complete document, so the dump is always the
// challenge: nothing can wait for the post-verification reload, and nothing can
// click the Turnstile checkbox a managed challenge asks for. Measured on
// icy-veins.com: every --dump-dom variant (--virtual-time-budget, --timeout)
// returned "Just a moment...".
//
// (Its dump also CONTAINS "Verification successful. Waiting for ... to
// respond" -- a display:none template div in the challenge page, not a pass.
// The regex renderer cannot see display:none, so do not read it as progress.)
//
// WHAT THIS DOES INSTEAD
// Drives the same binary through Playwright (it is a real Chromium), then
// reuses waitOutChallenge, which clicks Turnstile. On icy-veins that cleared
// 5/5. Two things matter and were each tested:
//   - NO yousoro init script. CloakBrowser's fingerprint is patched in C++; the
//     JS overrides would paper over it with detectable getters.
//   - ignoreDefaultArgs --enable-automation, as the official cloakbrowser
//     wrapper does. The wrapper itself is NOT needed: plain Playwright with
//     executablePath passed the same test.
// Waiting without the click did NOT clear it, CDP attached or not.
//
// It costs a full browser session (~10-30s), so callers run it only when the
// cheap --dump-dom came back as a CHALLENGE. A hard block (Google /sorry/, an
// image CAPTCHA) cannot be waited or clicked out of and does not reach here.

// ---------------------------------------------------------------------------
// Cookie jar + routing memory for the live tier
// ---------------------------------------------------------------------------
//
// WHY A JAR
// Every live fetch used to start from an empty profile, so a Turnstile that was
// solved a minute ago had to be solved again. Measured on danbooru.donmai.us:
// clearing the challenge costs 4-13s; replaying the stored cf_clearance cookie
// in a fresh CloakBrowser loads the real page first try in ~2s (3/3, with and
// without a fixed --fingerprint seed). The cookie is valid for a year.
//
// One JSON storageState per HOSTNAME, under tmpdir(): it lives as long as the
// sandbox, which is the right lifetime. Saved only after a fetch that got
// through; deleted after one that was blocked, so a tainted jar (Google's
// _GRECAPTCHA after a /sorry/) is not replayed into the next attempt.
//
// WHY ROUTING MEMORY
// The jar existing means "this host needed the live tier before". Such hosts
// go to it FIRST, skipping yousoro's challenge wait and the --dump-dom, which
// was ~30s of the 40s a danbooru fetch used to take. CLOAK_FIRST_HOSTS seeds it
// for hosts measured to always need it:
//   - danbooru (*.donmai.us): Turnstile on every first visit; yousoro's engine
//     never passes it, --dump-dom can only capture it.
//   - Google: Playwright's Chromium got /sorry/ 4/4 (headless and headed);
//     CloakBrowser got real results on some tries from the same IP. It is still
//     an IP-rate lottery, but only one engine holds tickets.

export const CLOAK_JAR_DIR = join(tmpdir(), "pa-cloak-jar");

const CLOAK_FIRST_HOSTS = [/(^|\.)donmai\.us$/, /^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/];

export function cloakJarPath(url: string): string {
	return join(CLOAK_JAR_DIR, `${new URL(url).hostname}.json`);
}

/** True when `url`'s host should go straight to the live CloakBrowser tier. */
export function cloakFirst(url: string): boolean {
	const host = new URL(url).hostname;
	return CLOAK_FIRST_HOSTS.some((re) => re.test(host)) || existsSync(cloakJarPath(url));
}

function loadJar(path: string): object | undefined {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return undefined; // missing or corrupt: start clean
	}
}

// Atomic (write + rename) so two concurrent fetches of one host cannot leave a
// half-written file for the next one to choke on.
function saveJar(path: string, state: object): void {
	try {
		mkdirSync(CLOAK_JAR_DIR, { recursive: true });
		const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
		writeFileSync(tmp, JSON.stringify(state));
		renameSync(tmp, path);
	} catch {
		// Best-effort: a jar that cannot be written costs speed, not correctness.
	}
}

export interface CloakLiveOptions {
	url: string;
	fingerprint?: string;
	challengeWaitMs?: number;
	timeoutMs?: number;
}

export interface CloakLiveResult<T> {
	status: number | null;
	title: string;
	finalUrl: string;
	blocked: boolean;
	/** Whatever `read` returned from the live page after the challenge. */
	read: T;
}

/**
 * Load `url` in a Playwright-driven CloakBrowser, wait out (and click) any
 * challenge, then hand the live page to `read`. Rendering is the caller's, so
 * yousoro can use its DOM walker and cloak_browse its string renderer.
 */
export async function cloakFetchLive<T>(
	chromium: Chromium,
	opts: CloakLiveOptions,
	onProgress: (msg: string) => void,
	// biome-ignore lint/suspicious/noExplicitAny: playwright page
	read: (page: any) => Promise<T>,
): Promise<CloakLiveResult<T>> {
	const args = ["--no-sandbox", "--disable-dev-shm-usage"];
	if (opts.fingerprint) args.push(`--fingerprint=${opts.fingerprint}`);
	const browser = await chromium.launch({
		executablePath: CLOAKBROWSER_BINARY,
		headless: true,
		args,
		ignoreDefaultArgs: ["--enable-automation"],
	});
	try {
		const jar = cloakJarPath(opts.url);
		const storageState = loadJar(jar);
		const context = await browser.newContext(storageState ? { storageState } : {});
		const page = await context.newPage();
		const resp = await page.goto(opts.url, {
			waitUntil: "domcontentloaded",
			timeout: opts.timeoutMs ?? 30000,
		});
		let status: number | null = resp ? resp.status() : null;
		let title: string = await page.title();
		let vtext = await visibleText(page);
		if (looksChallenge(title, vtext)) {
			vtext = await waitOutChallenge(page, opts.challengeWaitMs ?? 25000, onProgress);
			title = await page.title();
			// Same rule as yousoro: a challenge that cleared makes its 403 moot.
			if (!looksChallenge(title, vtext)) {
				status = 200;
				// The reload after verification is a fresh navigation; let it settle
				// before reading, or `read` races a half-built DOM.
				await page.waitForLoadState("domcontentloaded").catch(() => {});
				await page.waitForTimeout(1500);
				title = await page.title();
				vtext = await visibleText(page);
			}
		}
		const blocked = looksChallenge(title, vtext) || looksBlocked(status, vtext);
		if (blocked) rmSync(jar, { force: true });
		else saveJar(jar, await context.storageState());
		return { status, title, finalUrl: page.url(), blocked, read: await read(page) };
	} finally {
		await browser.close();
	}
}
