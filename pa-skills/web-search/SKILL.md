---
name: web-search
description: >-
  Search the web, fetch a URL, read a web page, look something up online, or
  verify a fact — in the pa sandbox. USE THE yousoro_browse TOOL, never curl /
  wget / fetch / ad-hoc Playwright: plain HTTP clients and bare headless
  browsers are fingerprinted and blocked (403/429/503) by search engines,
  Reddit, and Cloudflare-fronted sites, so curl wastes attempts and fails. yousoro_browse masks the browser
  fingerprint, waits out Cloudflare challenges, and retries. Trigger whenever a
  fetch is blocked, a page has no answer, or you need to research a topic / find
  docs / news / papers. Covers link harvesting (extract="a" extract_attr="href")
  and bounded BFS across pages.
  以 yousoro_browse 於 pa 匣中搜網、讀頁，勿用 curl／wget／fetch。
trigger_keywords:
  - search
  - look up
  - find
  - browse
  - check url
  - verify fact
  - research
  - web search
  - online
  - google
  - duckduckgo
  - reddit
  - what is
  - who is
  - when was
  - where to
  - how to
  - news about
  - latest
  - update on
  - check
  - see
  - view
  - get info about
  - tell me about
  - learn about
  - investigate
  - explore
  - discover
auto_load: true
---

# web-search

(Answer the user in the user's language.)

Robust web research from the pa sandbox. Reddit, Cloudflare sites and search engines block the sandbox IP on a bare headless browser, so **always use the `yousoro_browse` tool** (`pa-yousoro-browse` extension), never ad-hoc Playwright or `curl`.

## Overview: harvest links, follow the good ones

One page rarely has the whole answer. Loop:

1. **Fetch** a page (+ text).
2. **Harvest links** as `(anchor text, absolute URL)` pairs.
3. **Score** links by how promising anchor/URL look for the goal.
4. **Follow** the top few, bounded hops, until the answer appears.

Anchor text is the key signal for where to go next. Don't blindly follow bare URLs; read the text first.

## yousoro_browse

Key params:

- `url`: page to fetch (http/https).
- `extract`: CSS selector; returns innerText of each match.
- `extract_attr`: attribute also returned per match. **`"href"` + `extract="a"` = harvest links** (resolved absolute URLs).
- `scroll` / `scroll_wait_ms`: scroll lazy/infinite feeds (Reddit, Twitter mirrors). Start feeds at `scroll=5`.
- `wait_ms`: wait longer on JS-heavy pages (`3000`+).
- `max_attempts`: backoff retries when blocked (default **2**: one backoff, then escalate to cloak; don't change).
- `max_chars`: inline page-text budget (default 8000). `max_items`: inline `extract` list budget (default 50).
- `format`: `"markdown"` (default) / `"text"` / `"html"`. Below.

### `format="markdown"` (default): keeps link targets

`"text"` = `innerText`, flat: headings, list nesting and **every link URL** lost. You see a link but not where it goes, and must refetch with `extract="a" extract_attr="href"`: two fetches per page. Hence not the default.

`"markdown"` keeps headings, lists (nested), tables, code blocks, quotes; links as `[text](absolute URL)`. Hidden stuff (`display:none` images, cookie banners) dropped. Same-page anchors → `#frag`.

**Cost**: same wiki page, `text` 41k chars, `markdown` 86k (639 links). But **inline cost is the same**: the preview is always capped by `max_chars`; markdown packs more info into the same budget; the rest goes to the file, and the file costs no context. Use `"text"` only for plain text with no markup.

**Have markdown? Don't refetch with `extract="a"` for links**: they're already in the text.

### Full text in files, preview returned (two files per fetch)

Every fetch writes **two files** to `/tmp` and reports both paths; the return is only a preview:

```
/tmp/pa-browse-<host>-<ts>-<rand>.txt    full rendered text (+ extract list)
/tmp/pa-browse-<host>-<ts>-<rand>.html   raw DOM as fetched
```

Same stem. Readable by default, raw markup still on disk.

- Truncation is from the top, so **the page tail is only in the file**. The report lists line ranges of both parts: jump to the tail with `read path="<path>" offset=<n>`, or search with `rg -n "pattern" "<path>"`.
- **Rendering missed something** (tables, forms, an expected value)? **Read the `.html`**, don't refetch with `format="html"`: same bytes, one request fewer.
- Link lists saved as **TSV** (`text<TAB>href`, one per line), good for `rg`, `cut`.
- Same as pi's `bash` tool (overflow to `/tmp/pi-bash-*.log`). Files pile up for the sandbox's life.

**See "truncated"? Don't raise `max_chars` and refetch: the text is already in the file; read it.**

### Blocked → auto-escalates to CloakBrowser (don't report failure yourself)

The tool masks automation fingerprints and retries transient blocks; **if still blocked, it refetches with CloakBrowser itself**, and on success says so on the first line: `Engine: cloakbrowser (yousoro was blocked; escalated automatically)`. So:

- **No need to call `cloak_browse` by hand**: `yousoro_browse` already did.
- Three tiers: `yousoro` → `cloakbrowser` (`--dump-dom`) → `cloakbrowser-live` (driven live: waits out Cloudflare, clicks Turnstile / reCAPTCHA checkbox / "I am human" button). `Engine: cloakbrowser-live` = tier 3 result; text is trustworthy, `extract` was re-run on that page.
- `Blocked: true` **after escalation** = both engines failed; really can't get through: **don't hammer it, don't retry the same tool**.
- **A block is about this one URL, not the user's network/IP.** Check-page wording like "unusual traffic from your network" or "Confirm you are human" is the site's stock text, not evidence the user's IP is blocked. **Don't avoid other URLs because of it**: other pages on the same site, and other sites, fetch as normal.
- **Human puzzle** (image CAPTCHA like "select all images with …", or a reCAPTCHA box that won't pass): the tool doesn't solve it; don't try. If this page's content is needed, **give the user the URL**: ask them to open it in their own browser, pass the check, and paste back what's needed. If another source can answer, use that.
- Only with `escalate=false` is there no escalation; the report then says "Next step: cloak_browse url=...": do it, don't report "site blocked" to the user.
- Page fetched some other way (not `yousoro_browse`) got 403/429/503 or a CAPTCHA? **Try `cloak_browse` on the same URL** before saying it can't be read.

### Harvest a page's links

```
yousoro_browse url="https://example.com/topic" extract="a" extract_attr="href"
```

Returns a numbered `text` + `[href] URL` list: your candidate set.

To narrow to real content links, pick the content area if known (`article a`, `main a`, `h2 a`, `.post a`): cuts nav/footer/login noise before scoring.

## screenshot_url (see the look, not the text)

To **see how a page looks** (check UI, verify layout, record a page's state), use `screenshot_url`. Renders with the same masked Chromium (JS fully run), **writes a PNG to a file**, returns the path, not the image.

- `url`, `path` (must end `.png`; relative paths land in the project and persist; `/tmp` dies with the sandbox).
- `wait_for_selector`: wait for a selector before capturing. For JS-rendered UIs, better than guessing a delay.
- `full_page`, `selector`, `width`/`height`, `scale` (2 = sharp text, ~4× bytes).
- **Refuses to overwrite** an existing file; pick another path. Block/CAPTCHA page: **writes nothing** and says so.
- To view: `read path="<path>"` (attaches the image). Only if `read` says the model doesn't support images, use `inspect_image image="<path>"`.

Text → `yousoro_browse`; look → `screenshot_url`. Don't mix them up.

## detect_ui_elements (find positions, to crop and inspect)

Have a screenshot and need **where elements are** (to crop and inspect each, or decide where to click)? Use `detect_ui_elements`. Returns a box per element: `x, y, width, height`, original-image pixels (top-left origin), integers, usable directly for cropping.

- Coarse classes (eight: Button, Input_Elements, Navigation, Information_Display, Menu, Sidebar, Visual_Elements, Others), and **no text**. To learn what a region says, crop to its box and `read` it (`inspect_image` for models without vision).
- `min_confidence` (default .25; .5 for precise, .1 for more), `iou_threshold`, `label`, `limit`.
- Good on **real app screenshots**; mostly returns `Unknown` on plain HTML pages. Normal, not a bug.

Flow: `screenshot_url` (capture) → `detect_ui_elements` (locate) → crop → `read` (look).

## cloak_browse (hard cases)

**For**: reCAPTCHA v3, Cloudflare Turnstile, behavioral detection (mouse/keyboard tracking).

CloakBrowser is a Chromium fork with **71 C++ source-level patches** (not JS patches), so it passes reCAPTCHA v3 (0.9 score, server-verified), Turnstile, FingerprintJS etc.

Key params:

- `url`: page to fetch (http/https).
- `humanize`: `true`/`false`, human behavior simulation (Bézier curves, real typing timing). **Default `true`**.
- `headless`: `true`/`false`. Default `true`.
- `format`: `"markdown"` (default) / `"text"` / `"html"`. Default gives readable markdown with link URLs. `"html"` = raw DOM, **rarely needed**: the raw DOM is always written to a `.html` file.
- `fingerprint`: optional fixed fingerprint seed (same seed per site looks like a returning visitor).
- `max_chars`: inline budget (default 8000).

```
cloak_browse url="https://example.com"
```

**Full text in files, preview returned** (same as `yousoro_browse`, same footer): every fetch writes `<stem>.txt` (full rendered text) and `<stem>.html` (raw DOM) and reports both paths. See "truncated"? Don't refetch; suspect bad rendering? Read the `.html`.

**Its markdown is noisier than `yousoro_browse`'s**, not a bug: `--dump-dom` returns a string with no live page to ask what's visible, so `display:none` images and cookie banners stay (same wiki page: yousoro 86k chars, cloak 136k, the difference almost all hidden nav). **When both work, use `yousoro_browse` first**; cloak only for sites needing reCAPTCHA v3 / behavioral evasion.

**Notes**:
- `yousoro_browse` **auto-escalates** to `cloak_browse` when blocked (above). Call this tool by hand only when: (1) you **already know** the site needs reCAPTCHA v3 / Turnstile / behavioral evasion; (2) a fetch made some other way was blocked. Otherwise `yousoro_browse` is enough; don't chain the two yourself.
- **Behavioral detection needs `humanize=true`** (the default), or it may still be caught.
- The sandbox has the **free v146**, not Pro. reCAPTCHA v3 may fail; that's normal, not your fault. **Don't tell the user to buy a license**: there's no Pro path here, it's just noise. If it fails, find another source.

## Research loop (bounded BFS)

Follow this. **Bound it**; don't crawl forever.

1. **Seed.** Pick 1–3 start URLs.
   - Known site? Start there.
   - Need to find sources? Start from a readable search results page (see **Recommended search engines and sources** below).
   - Search engine blocks or strips links? Go straight to a trusted site, or the topic's hub/index page.

## Recommended search engines and sources

(Tested from the sandbox, located in Tokyo. Use what works; avoid Cloudflare-walled ones.)

**Meta search (finding sources):**

- ✅ **DuckDuckGo HTML**: `https://html.duckduckgo.com/html/?q=...`: most stable. Full links and snippets. Result URLs wrapped in a `https://duckduckgo.com/l/?uddg=<encoded>` redirect; decode `uddg` for the real target.
- ✅ **Yahoo**: `https://search.yahoo.com/search?p=...`: good, **direct** (unwrapped) result URLs, rich snippets. "Powered by Bing", but works even when Bing itself doesn't.
- ❌ **Google**: `https://www.google.com/search?q=...`: **now mostly redirects to the `/sorry/` block page** ("detected unusual traffic", HTTP **200**, title = requested URL, so old checks missed it and reported success; fixed, now correctly `Blocked: true` and escalates to cloak). Google is strictest on automated access. **Don't use Google first**; use DuckDuckGo/Yahoo. yousoro_browse now tries live CloakBrowser first for Google (Playwright Chromium always hits /sorry/); sometimes works, but it's rate-limit luck; don't fire repeatedly. When it works the SERP is Japanese with tracker-wrapped links (`&hl=en&gl=us` helps a little).
- ✅ **Bing**: `https://www.bing.com/search?q=...`: **works now** (yousoro_browse's mask has a Google Chrome UA and real GPU; the old CAPTCHA is gone). Direct URLs, rich snippets.

**Old brands / alt meta search (mostly metasearch fronts now, not own crawlers):**

- ✅ **Dogpile**: `https://www.dogpile.com/serp?q=...`: works, clean results, direct URLs.
- ✅ **MetaCrawler**: `https://www.metacrawler.com/serp?q=...`: works (same System1 family as Dogpile).
- ✅ **Startpage**: `https://www.startpage.com/sp/search?query=...`: works, proxied Google results.
- ✅ **Naver** (Korean): `https://search.naver.com/search.naver?query=...`: works, but lots of Korean ads at the top.
- ❌ **Lycos**: `search.lycos.com` doesn't resolve (ERR_NAME_NOT_RESOLVED, dead).
- ❌ **Ask.com / Excite**: old search paths 404 (search removed).
- ✅ **WebCrawler**: `https://www.webcrawler.com/serp?q=...`: **works now** (was Cloudflare 403; yousoro's mask gets through).
- ❌ **Mojeek**: ALTCHA CAPTCHA ("Verification required", not transient, doesn't self-solve; yousoro_browse correctly reports `blocked: true`).
- ✅ **Yandex**: `https://yandex.com/search/?text=...`: **works now** (was SmartCaptcha; yousoro's mask is enough).

**Direct sources (skip meta search when you know the domain):**

- ✅ **GitHub**: `https://github.com/search?q=...&type=repositories` (no login). Also `github.com/topics/<topic>`, `github.com/trending`. Heavy nav boilerplate; filter to `github.com/<user>/<repo>` links or use a content-area selector.
- ✅ **Hugging Face**: `https://huggingface.co/models?...&sort=trending`: most structured source for finding models. Filter with URL facets, e.g. `&library=gguf`, `&other=ollama`, `&pipeline_tag=text-generation`.
- ✅ **Reddit**: works; yousoro_browse solves its JS challenge. Use `scroll=5+` for feeds/comments.
- ✅ **GitLab**: `https://gitlab.com/explore/projects`, `gitlab.com/search?search=...`: **works now** (was Cloudflare "Just a moment" 403; yousoro's mask gets through).

**Communities / forums (real people's opinions):**

- ✅ **Hacker News**: public JSON API, no scraping, never blocked; best. `https://hn.algolia.com/api/v1/search?query=<q>&tags=story` (by points), `.../search_by_date?query=<q>&tags=story` (by date), `tags=comment` for comments. Structured JSON: title, url, points, num_comments, objectID.
- ✅ **4chan**: official JSON API, not blocked: `https://a.4cdn.org/<board>/catalog.json` (all threads), `https://a.4cdn.org/<board>/thread/<no>.json`. **No native full-text search** (`find.4chan.org` is Cloudflare 403); fetch catalog.json and filter `com`/`sub` yourself. `/g/` is the tech board; its recurring **"/lmg/" (Local Models General)** thread is the local-models hub.
- ⚠️ **Twitter/X**: login wall on the site itself. **Alternative frontends work** (below).

**Alternative frontends / proxies (read walled services):**

- ✅ **fxtwitter and family**: single-tweet proxy: `https://api.fxtwitter.com/<user>/status/<id>` returns JSON (tweet text, stats). Same family: vxtwitter, fixupx. **Single tweets only**, no search.
- ✅ **Nitter (poast)**: `https://nitter.poast.org/search?q=<q>&f=tweets`: **can search Twitter**! Most public Nitters are dead; this one lives (occasionally needs a retry).
- ✅ **Redlib** (Reddit frontend): `https://redlib.catsarch.com/r/<sub>/search?q=<q>&restrict_sr=on`: no Reddit JS challenge, clean results. Other instances: redlib.perennialte.ch etc.
- ✅ **Priviblur** (Tumblr frontend): `https://priviblur.pussthecat.org/search/<q>`: works.
- ❌ **SearXNG (searx.be, yewtu.be Invidious)**: mostly antibot 503 (unixfox verification page). searx.tiekoetter loads but GET search redirects to the home page; unreliable.

General rule: public mirrors (Nitter, Redlib, Invidious, SearXNG) **change health over time**. One instance dead? Switch; find live ones via github.com/zedeus/nitter and instance uptime pages.

**Other good starting points (all tested working):**

- ✅ **Wikipedia**: `https://en.wikipedia.org/w/index.php?search=<q>`: hub for background, definitions, citations.
- ✅ **Lobsters**: `https://lobste.rs/search?q=<q>&what=stories&order=relevance`: tech forum, quality links.
- ✅ **Stack Exchange API**: `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=<q>&site=stackoverflow`: JSON, technical Q&A. **First choice** (no challenge, clean).
- ✅ **Stack Overflow / Stack Exchange web**: `https://stackoverflow.com/questions?tab=Newest`, `https://stackexchange.com/`: **work now**. They use Cloudflare's "403-then-redirect" gate: first a 403 challenge page, then the real page once the fingerprint passes. yousoro_browse waits it out. (The API above is still better for structured queries.)
- ✅ **Marginalia**: `https://search.marginalia.nu/search?query=<q>`: **works now** (used to time out). Independent index, favors long-form, old-web, non-commercial pages unlike mainstream engines; good for obscure sources.

**JSON / API endpoints (all tested working, better than scraping HTML):**

- ✅ **Wikipedia API**: `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=<q>&format=json`: cleaner than HTML.
- ✅ **GitHub API**: `https://api.github.com/search/repositories?q=<q>&sort=stars`: JSON; total_count, full_name, stars etc. Unauthenticated limit ~10/min.
- ✅ **arXiv API**: `https://export.arxiv.org/api/query?search_query=all:<q>&max_results=<n>`: Atom XML. ❗ **Spaces become OR**; join phrases with `+` or quote them (e.g. `all:%22local+llm%22`).
- ✅ **npm registry**: `https://registry.npmjs.org/-/v1/search?text=<q>&size=<n>`: JSON, package discovery.
- ❌ **PyPI search**: `pypi.org/search` is CAPTCHA'd (Client Challenge). Known package name? Use `https://pypi.org/pypi/<name>/json`.

## Tool comparison

| tool | engine | strength | for |
|------|------|------|----------|
| `yousoro_browse` | Chromium (Playwright + JS patches) | fast, light, handles Cloudflare 403-then-redirect | general browsing, Cloudflare challenge pages |
| `screenshot_url` | Chromium (same masking) | runs JS and captures the look, writes PNG to file (no base64) | view UI, check layout, page state |
| `detect_ui_elements` | ONNX (onnxruntime-node) | UI element boxes (x,y,w,h) for cropping | locate, crop, verify layout |
| `cloak_browse` | Chromium (CloakBrowser C++ patches) | **reCAPTCHA v3 (0.9)**, TLS fingerprint spoofing, behavior simulation | reCAPTCHA v3, Turnstile, behavioral detection |

**Choosing:**
- **General sites / Cloudflare**: `yousoro_browse` (fastest).
- **Hard WAFs (DataDome, PerimeterX)**: `cloak_browse`. No Firefox path here, so no other engine to try; if it fails, find another source.
- **reCAPTCHA v3 / Turnstile / behavioral detection**: `cloak_browse` (the only free option that passes reCAPTCHA v3).
- **One tool failed**: only two Chromium paths here (yousoro/cloak), and the first already escalates to the second. Both failed → **find another source**; don't switch tools.

General: most Cloudflare "Just a moment" interstitials now clear in yousoro_browse by themselves (Google Chrome fingerprint, real GPU, waits it out). These sites use a **"403-then-redirect"** gate: a 403 challenge page first, the real page once the fingerprint passes; so the initial 403 isn't a real block, the tool waits, and counts it as 200 once cleared. But **image CAPTCHAs (Mojeek), Google's `/sorry/` rate block, and the hardest managed challenges (find.4chan.org) still don't pass**: not a fingerprint issue, they need a human. Still `blocked: true` after retries? Don't hammer it: if the page is needed, give the user the URL to pass themselves; otherwise find another source. Other URLs fetch as normal.

**`yousoro_browse` auto-escalates to CloakBrowser when blocked** (above), so `Blocked: true` means both engines failed, not that the strongest wasn't tried.

**Hard cases:**
- **reCAPTCHA v3**: only `cloak_browse` has a chance. Free v146, not Pro, so not guaranteed.
- **Cloudflare Turnstile**: `yousoro_browse` (403-then-redirect handling) and `cloak_browse` (C++ level) both work.
- **DataDome / PerimeterX**: try `cloak_browse`; these are the hardest, often fail; switch source early.
- **Behavioral detection (mouse/keyboard)**: `cloak_browse`'s `humanize=true` simulates real human behavior.

2. **Read and harvest.** Each page:
   - Read the text. **If it answers, stop and report**, citing the URL.
   - Otherwise harvest links (`extract="a" extract_attr="href"`).

3. **Score candidates.** Each `(text, url)` by relevance to the goal:
   - Anchor contains the question's key terms → high
   - URL path looks like an article/story/doc (`/article/`, `/story/`, `/blog/`, dated slug, `/docs/`) → up
   - Clearly not content (login, signup, privacy, terms, share, `mailto:`, external social, tag/category index) → drop
   - Already visited → drop

4. **Follow.** Visit the top **2–3** scored links. Back to step 2.

5. **Stop conditions (obey all):**
   - Found the answer → report it. **Always cite the exact URL.**
   - **Depth limit: 3 hops from the seed.**
   - **Budget: ~8–10 page fetches for a normal question.** Hit it with no answer? Report what you found, the best leads, and that the answer is unconfirmed. Don't silently keep going.
   - Two pages in a row with no new relevant links → back up, try the next-best unexplored candidate, or another seed.

Keep a short list of **visited URLs** and **good unexplored candidates** so you can back up without looping.

## Report

- Answer first.
- **Cite the source URL for every claim.** If combined from several pages, list them.
- Blocked or inconclusive? Say so plainly, and list the best leads found.

## Traps

- **Never hand-set an `Accept` header anywhere**: some sites (Reddit) return a stripped three-item fallback. yousoro_browse already avoids this.
- Feeds (Reddit, mirrors) need `scroll` to load beyond the first few items.
- `extract` returns **innerText**; only `extract_attr` returns URLs. Harvesting links **must** pass `extract_attr="href"`.
- A block is about one URL; don't conclude the user's IP is blocked. Still `blocked: true` after retries (including auto-escalation to CloakBrowser)? Don't hammer it; if the page is needed, give the user the URL to pass the check themselves, otherwise find another source. Other URLs fetch as normal.
- Prefer a content-area selector (`article a`, `main a`) over bare `a` to cut nav/boilerplate from the candidate set.
