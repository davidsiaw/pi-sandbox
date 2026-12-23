---
name: pa-console
description: >-
  How to drive and debug a live web page with the page_console /
  page_screenshot / page_close tools in the pa sandbox. Read this BEFORE using
  them: it covers the REPL loop, the traps that silently waste a debugging
  session, and recipes. Trigger when reproducing "I click this and X happens",
  finding why a button does nothing, reading JS errors from a localhost app,
  driving a UI and inspecting the result, or screenshotting post-interaction
  state. 以 page_console 驅動網頁、讀其 console。
---

# pa-console: live page REPL

Three tools, one live headless Chromium page:

| tool | does |
|---|---|
| `page_console(url?, script?, width?, height?, settle_ms?)` | open / drive / drain the live page |
| `page_screenshot(path?, full_page?, selector?)` | PNG of its **current** state |
| `page_close()` | release the browser (idempotent) |

Plus `/page-status` and `/page-close` for the human.

## Which tool

| situation | tool |
|---|---|
| "click this, **then** look" | **`page_console`** |
| read a page's text | `yousoro_browse` |
| photo of a URL as first loaded | `screenshot_url` |
| photo of a page **after** interacting | **`page_screenshot`** |

`screenshot_url` and `yousoro_browse` reload every call: *initial* state only. Bug needs a click first? They can't show it.

## Loop

```
page_console(url="http://localhost:3000/")        # 1. open
page_console(script="document.querySelector('#pay').click()")   # 2. drive
page_console()                                     # 3. drain late output
page_screenshot(path="state.png")                  # 4. (optional) look
page_close()                                       # 5. release
```

Args all optional, compose:

- `url` only: discard old page entirely (**incl. cookies and localStorage**), load fresh.
- `script` only: run JS in the open page.
- both: fresh load, then run.
- **neither: just drain.** Collects errors fired after your last call returned.

## Reading the stream

```
     0ms  nav                       GET http://localhost:3000/  200
    17ms  log      /app.js:1        [app] mounted
   333ms  agent                     [agent] clicked Pay
   335ms  http                      POST /api/pay  500
   335ms  error    /api/pay:1       Failed to load resource: … 500
   745ms  uncaught /app.js:5        Cannot read properties of undefined (reading 'id')
                                    at http://localhost:3000/app.js:5:32
```

| kind | meaning |
|---|---|
| `nav` | navigation + HTTP status |
| `agent` | console output from **your injected script** |
| `log` `warn` `error` `info` `debug` | the page's own console |
| `uncaught` | thrown exception (bypasses console API) |
| `http` | 4xx/5xx response; often the real cause of "nothing happened" |
| `neterr` | request failed at network layer |
| `script` | **your snippet** failed (bad selector, typo); not a page bug |
| `return` | your snippet's return value |

Times = ms since page load, including your thinking time between calls. What matters: **spacing between rows in one drain**, not absolute numbers.

## Rules that bite

**1. REPL state lives on `window`.**

```js
page_console(script: "window.n = 41")     // ✅ survives to the next call
page_console(script: "const n = 41")      // ❌ gone; each eval is its own scope
page_console(script: "return window.n")   // → 41
```

**2. Never log a DOM node.** `console.log(el)` gives `JSHandle@node`, useless. Log a serialisable summary:

```js
console.log(el.outerHTML.slice(0, 200))
console.log(el.className, el.getBoundingClientRect().toJSON())
```

Objects arrive as DevTools' flat preview (`{id: 7, items: Array(2)}`), one level deep. Need contents? `return` the value instead; the `return` row is JSON.

**3. In-page clicks are untrusted.** `el.click()` gives `event.isTrusted === false`, same as typing it in DevTools. Fine almost always; a library that checks `isTrusted` can't be reproduced this way.

**4. A `script` row is your bug, not the page's.** Your snippet threw, usually a selector matching nothing. Rows above usually say why (e.g. element renders only after a fetch that returned 500).

**5. Late errors aren't lost.** They buffer and show on your next call. Clicked and stream looks clean? Do something else, then `page_console()` with no args before concluding it works.

## Element geometry: query the DOM, don't detect it

Page you control: **don't** screenshot + `detect_ui_elements`. Ask the DOM: exact, has text and ids, no vision call:

```js
page_console(script: `return [...document.querySelectorAll('button')]
  .filter(e => e.offsetParent !== null)          // visible only
  .map(e => ({ id: e.id, text: e.innerText, ...e.getBoundingClientRect().toJSON() }))`)
```

`page_screenshot` + `detect_ui_elements` only to see **rendering**: overlap, clipping, CSS the DOM can't describe.

## Recipes

**Reproduce "I click X and nothing happens"**

```js
page_console(url: "http://localhost:3000/")
page_console(script: "console.log('[agent] clicking'); document.querySelector('#pay').click()")
// then, after doing something else:
page_console()
```

Watch for an `http` row: a 500 is the commonest answer, in the same stream as the JS error it causes.

**Instrument and re-run.** Add `console.log` to app source, re-issue the *same* calls. Your logs appear inline, in true order, beside the page's errors; that interleaving is the point.

**Check what the user actually sees**

```js
page_console(script: "return { count: document.querySelector('#count').textContent, err: document.querySelector('.error')?.innerText ?? null }")
```

**Verify a fix didn't just move the crash.** After fixing: click again, wait, drain with no args. A sync error turned delayed looks identical until you drain.

## Housekeeping

`page_close()` when done: an idle headless Chromium holds ~350 MB for the rest of the session. Safe any time, even with nothing open; flushes undrained log to a file first, so closing never destroys evidence.

**"No page is open"**? Open one with `url=` first: page may have crashed, or `page_close` already ran.

Browser also closes automatically when the pi session ends.
