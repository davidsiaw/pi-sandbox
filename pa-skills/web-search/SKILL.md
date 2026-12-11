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

（此言雖文言，然答用戶當以用戶所用之語。）

於 pa 匣中穩健研網。匣之 IP 遭 Reddit、Cloudflare 之站、搜索引擎以裸 headless 覽器擋，
故**恆用 `yousoro_browse` 具**（出 `pa-yousoro-browse` 延），勿用臨時 Playwright 或 `curl`。

## 綱：集鏈，followed 善者

單頁鮮含全答。勝之環：

1. **取**頁（及其文）。
2. **集鏈**為 `(錨字, 絕對 URL)` 對。
3. **評**鏈，視錨字／URL 對目標之望。
4. **循**首數者，跳數有界，至答現。

錨字乃決下往何處之至要之信。勿盲循裸 URL——先讀其字。

## yousoro_browse 具

要參：

- `url`——所取之頁（http／https）。
- `extract`——CSS selector；返每中者之 innerText。
- `extract_attr`——每中者亦返之屬性。**以 `"href"` 配 `extract="a"` 集鏈**（返解析之絕對 URL）。
- `scroll` ／ `scroll_wait_ms`——為懶載／無限捲之 feed（Reddit、Twitter 鏡）捲之。feed 始以 `scroll=5`。
- `wait_ms`——JS 重之頁多候（試 `3000`+）。
- `max_attempts`——遭擋則退避重試（默 **2**：一退避而已，即升 cloak；勿改）。
- `max_chars`——內聯頁文之預算（默 8000）。`max_items`——內聯 `extract` 列之預算（默 50）。
- `format`——`"markdown"`（默）／`"text"`／`"html"`。見下。

### `format="markdown"`（默）：連鏈之徑亦存

`"text"` 乃 `innerText`，平而無構：標題、列之層、**及每一鏈之 URL** 皆失。
故見鏈而不知其所往，須再以 `extract="a" extract_attr="href"` 取之，一頁而兩取——
此所以不復為默也。

`"markdown"` 則存標題、列（含嵌套）、表、碼塊、引文，而鏈作 `[文](絕對 URL)`。
隱而不見者（`display:none` 之圖、cookie 幅）自去。同頁之錨縮為 `#frag`。

**其費幾何**：同一維基頁，`text` 四萬一千字，`markdown` 八萬六千字（含 639 鏈）。
然**內聯之費不增**——預覽恆以 `max_chars` 為限，`markdown` 不過於同一預算中載更多之訊耳；
餘者落於檔，檔不費脈。故默取 `markdown`。唯欲純文無標記者，取 `"text"`。

**既得 markdown，勿再以 `extract="a"` 重取一遍以求其鏈**——鏈已在文中。

### 全文入檔，預覽而已（每取二檔）

每一取，必書**二檔**於 `/tmp`，而告其二徑；所返者不過預覽：

```
/tmp/pa-browse-<host>-<ts>-<rand>.txt    所渲之全文（＋ extract 之列）
/tmp/pa-browse-<host>-<ts>-<rand>.html   原始 DOM，如取之貌
```

二者同幹而異尾。此即「讀頁之 curl」之意：默予汝可讀者，而原始之標記猶存於盤。

- 截斷自首而計，故**頁之尾唯存於檔**。報中明列兩段之行數，
  可徑以 `read path="<其徑>" offset=<n>` 跳至尾，或 `rg -n "pattern" "<其徑>"` 搜之。
- **疑其渲染有漏者**（表、表單、應有之值不見），**讀其 `.html`**，
  勿以 `format="html"` 重取——同一之位元，而省一請求。
- 鏈列存為 **TSV**（`text<TAB>href`，一行一筆），宜 `rg`、`cut`。
- 與 pi 之 `bash` 具同理（其溢出入 `/tmp/pi-bash-*.log`）。檔隨匣而滋。

**故見「truncated」勿忙提高 `max_chars` 重取——其文既在檔中，讀之即得。**

### 遭擋則自升 CloakBrowser（勿自報失敗）

具已掩自動化指紋、重試瞬擋；**若終仍遭擋，其自以 CloakBrowser 再取一過**，
得則返其文，而於首行明告 `Engine: cloakbrowser (yousoro was blocked; escalated automatically)`。
故：

- **不必汝手召 `cloak_browse`**——`yousoro_browse` 已自為之。
- 升有三級：`yousoro` → `cloakbrowser`（`--dump-dom`）→ `cloakbrowser-live`（活驅之，候 Cloudflare 之驗，自點 Turnstile 之框）。見 `Engine: cloakbrowser-live` 者，乃第三級所得，其文可信，`extract` 亦已重取於其頁。
- 若其報 `Blocked: true` **於自升之後**，乃二引擎皆敗，是真不得過也：
  **另尋一源，勿捶之，亦勿重試同一具**。
- 唯設 `escalate=false` 者不自升；其時報中明言「Next step: cloak_browse url=...」，
  當即從之，勿以「此站遭擋」覆命於用戶。
- 凡以他法取頁而遭 403／429／503 或 CAPTCHA 者（非經 `yousoro_browse`），
  **即以 `cloak_browse` 試同一 URL**，然後乃言不得。

### 集一頁之鏈

```
yousoro_browse url="https://example.com/topic" extract="a" extract_attr="href"
```

得 `text` + `[href] URL` 之號列。此汝之候選集也。

欲窄至真內容鏈，知內容區則擇之（如 `article a`、`main a`、`h2 a`、`.post a`），
先斬 nav／footer／login 之雜，後評。

## screenshot_url 具（觀其貌，非讀其文）

欲**觀頁之貌**（非讀其文）——察 UI、驗版式、存局中之網頁之狀——則用 `screenshot_url`。
其以同一掩指紋之 Chromium 渲之（JS 盡行），而**書 PNG 於檔**，返其徑，非返其像。

- `url`、`path`（須 `.png`；相對之徑落於工中，越匣而存；`/tmp` 者匣去即滅）。
- `wait_for_selector`——候某 selector 現乃截。凡 JS 所渲之 UI，用此勝於猜時。
- `full_page`、`selector`、`width`／`height`、`scale`（2 則字銳而四倍其重）。
- 既有其檔則**拒不覆**，別指一徑。頁若為擋／CAPTCHA，則**不書**其檔而告之。
- 欲觀其像，繼以 `read path="<其徑>"`（`read` 自附其像於談）；
  唯 `read` 報「此模不支圖」者，乃改用 `inspect_image image="<其徑>"`。

讀其文用 `yousoro_browse`；觀其貌用 `screenshot_url`。二者勿混。

## detect_ui_elements 具（求其位，俾裁而察之）

既得截圖，欲**知諸元之所在**（以裁其片、逐一察之，或定所當擊之處）——則用 `detect_ui_elements`。
其返每元之框：`x, y, width, height`，皆原圖之像素（左上為原），整數，可徑用於裁。

- 其類粗（八而已：Button、Input_Elements、Navigation、Information_Display、Menu、Sidebar、Visual_Elements、Others），
  且**不取其文**。欲知某片何言，裁至其框，乃 `read` 之（不支圖之模則用 `inspect_image`）。
- `min_confidence`（默 .25；欲精則 .5，欲多則 .1）、`iou_threshold`、`label`、`limit`。
- 於**真應用之截圖**乃善；於樸素之 HTML 頁多返 `Unknown`，此其常也，非誤。

其流：`screenshot_url`（截）→ `detect_ui_elements`（求位）→ 裁 → `read`（觀）。

## cloak_browse 具（重難點突破）

**適用場景**：reCAPTCHA v3、Cloudflare Turnstile、行為檢測（Mouse/Keyboard tracking）。

CloakBrowser 乃 Chromium 之 fork，具 **71 處 C++ 源級修補**（非 JavaScript 修補），
故能過 reCAPTCHA v3（0.9 分，服務器驗證）、Turnstile、FingerprintJS 等。

要參：

- `url`——所取之頁（http／https）。
- `humanize`——`true`／`false`，啟人類行為模擬（Bézier 曲線、真實打字時序）。**默 `true`**。
- `headless`——`true`／`false`，頭less 模式。默 `true`。
- `format`——`"markdown"`（默）／`"text"`／`"html"`。默即予可讀之 markdown（含鏈之徑）。
  `"html"` 者原始 DOM，然**罕需之**：原始 DOM 每取必書於 `.html` 之檔。
- `fingerprint`——可選，固定指紋種子（同一站用同一種子，似回訪者）。
- `max_chars`——內聯之預算（默 8000）。

```
cloak_browse url="https://example.com"
```

**全文入檔，預覽而已**（與 `yousoro_browse` 同理，footer 亦同）：
每取必書二檔——`<幹>.txt`（所渲之全文）與 `<幹>.html`（原始 DOM）——而告其二徑。
見「truncated」勿忙重取；疑其渲染有漏，讀其 `.html`。

**其 markdown 較 `yousoro_browse` 為雜**，非誤也：`--dump-dom` 所返者字串耳，
無活頁可問何者可見，故 `display:none` 之圖、cookie 幅皆不能去
（同一維基頁：yousoro 八萬六千字，cloak 十三萬六千字，其差幾盡在隱藏之導航）。
**二者皆可時，先取 `yousoro_browse`**；唯站需 reCAPTCHA v3／行為檢測者，乃用 cloak。

**注意**：
- `yousoro_browse` 遭擋則**自升** `cloak_browse`，不待汝召（見上節）。
  故手召此具者，唯二時：一曰**已知**其站需 reCAPTCHA v3／Turnstile／行為檢測；
  二曰以他法取頁而遭擋。餘則召 `yousoro_browse` 足矣，勿自串二具。
- **行為檢測必啟 `humanize=true`**（默即真），否則仍可能被識破。
- 匣中預備者為 **免費版 v146**，非 Pro。故 reCAPTCHA v3 未必得手，不得亦常事，
  勿以此為己過，亦**勿告用戶購 license**——匣中無 Pro 之途，言之徒擾。不過則另尋一源。

## 研之環（有界 BFS）

循此法。**界之**勿永爬。

1. **種。**擇一至三始 URL。
   - 有定站？始於此。
   - 需覓源？始於可讀之搜索果頁（見下**薦用之搜索引擎與源**）。
   - 若搜索引擎返擋或去鏈，則徑往可信之站或題之樞頁／索引頁。

## 薦用之搜索引擎與源

（自匣中試之，地定於東京。用可通者，避 Cloudflare 牆者。）

**元搜索（覓源）：**

- ✅ **DuckDuckGo HTML**——`https://html.duckduckgo.com/html/?q=...`——最穩。
  鏈全、snippet 全。果之 URL 裹於 `https://duckduckgo.com/l/?uddg=<編碼>` 轉向；
  解 `uddg` 參之編碼得真的。
- ✅ **Yahoo**——`https://search.yahoo.com/search?p=...`——佳，返**直**（未裹）之果 URL 及豐 snippet。
  雖曰「Powered by Bing」，然 Bing 自身不通時此仍通。
- ❌ **Google**——`https://www.google.com/search?q=...`——**今多轉 `/sorry/` 之擋頁**
  （「detected unusual traffic」，HTTP **200**，題為所求之 URL，故昔之檢查不能識，
  誤報為得其頁；已修，今正報 `Blocked: true` 而自升 cloak）。
  Google 於自動之訪最嚴。**勿以 Google 為首選**，取 DuckDuckGo／Yahoo。
  今 yousoro_browse 遇 Google 先用 live CloakBrowser（Playwright 之 Chromium 必遭 /sorry/），時或得通，然仍屬 IP 速率之運，勿連發。
  偶通之時，其 SERP 亦為日文、鏈裹 tracker（綴 `&hl=en&gl=us` 稍可）。
- ✅ **Bing**——`https://www.bing.com/search?q=...`——**今通**（yousoro_browse 之指紋掩護既備 Google Chrome UA、真 GPU，昔之 CAPTCHA 不復現）。返直 URL、豐 snippet。

**舊牌／替代元搜索（多已轉為 metasearch 面子，非自爬）：**

- ✅ **Dogpile**——`https://www.dogpile.com/serp?q=...` ——通，果潔、URL 直。
- ✅ **MetaCrawler**——`https://www.metacrawler.com/serp?q=...` ——通（與 Dogpile 同屬 System1）。
- ✅ **Startpage**——`https://www.startpage.com/sp/search?query=...` ——通，Google 果代取。
- ✅ **Naver**（韓）——`https://search.naver.com/search.naver?query=...` ——通，但首多韓文廣告。
- ❌ **Lycos**——`search.lycos.com` DNS 不解（ERR_NAME_NOT_RESOLVED，已废）。
- ❌ **Ask.com ／ Excite**——旧搜索路徑 404（已去其搜索功能）。
- ✅ **WebCrawler**——`https://www.webcrawler.com/serp?q=...`——**今通**（昔 Cloudflare 403，yousoro 之掩既足以過）。
- ❌ **Mojeek**——ALTCHA CAPTCHA（「Verification required」，非瞬擋，不自解；yousoro_browse 正報 `blocked: true`）。
- ✅ **Yandex**——`https://yandex.com/search/?text=...`——**今通**（昔 SmartCaptcha，yousoro 之掩既足）。

**直源（知域則越元搜索）：**

- ✅ **GitHub**——`https://github.com/search?q=...&type=repositories`（無需登入）。
  亦 `github.com/topics/<題>`、`github.com/trending`。nav 樣板繁，宜濾至 `github.com/<user>/<repo>` 之鏈或用內容域 selector。
- ✅ **Hugging Face**——`https://huggingface.co/models?...&sort=trending`——覓模型之最結構化源。
  以 URL facet 濾之，如 `&library=gguf`、`&other=ollama`、`&pipeline_tag=text-generation`。
- ✅ **Reddit**——通；yousoro_browse 自解其 JS challenge。feed／評論用 `scroll=5+`。
- ✅ **GitLab**——`https://gitlab.com/explore/projects`、`gitlab.com/search?search=...`——**今通**（昔 Cloudflare「Just a moment」403，yousoro 之掩既足以過）。

**社群／論壇（覓真人之見）：**

- ✅ **Hacker News**——有公開 JSON API，不須爬、不遭擋，最佳。
  `https://hn.algolia.com/api/v1/search?query=<q>&tags=story`（按分），
  `.../search_by_date?query=<q>&tags=story`（按日），`tags=comment` 取評論。
  返結構 JSON：title、url、points、num_comments、objectID。
- ✅ **4chan**——官方 JSON API 不遭擋：`https://a.4cdn.org/<board>/catalog.json`（全緒）、
  `https://a.4cdn.org/<board>/thread/<no>.json`。**無原生全文搜索**（`find.4chan.org` 遭 Cloudflare 403），
  己取 catalog.json 而濾 `com`／`sub` 字。`/g/` 乃技術板，內有循環之 **「/lmg/」（Local Models General）**主題乃地方模型之樞。
- ⚠️ **Twitter／X**——本站登入牆。然**替代前端可用**（見下）。

**替代前端／代理（穿墙讀封閉之服務）：**

- ✅ **fxtwitter／其族**——單推代理：`https://api.fxtwitter.com/<user>/status/<id>` 返 JSON（tweet 內文、數據）。
  同屬：vxtwitter、fixupx。**只取單推**，不能搜索。
- ✅ **Nitter（poast）**——`https://nitter.poast.org/search?q=<q>&f=tweets` ——**能搜 Twitter**！多數公共 Nitter 已死，此一尚活（偶需重試）。
- ✅ **Redlib**（Reddit 前端）——`https://redlib.catsarch.com/r/<sub>/search?q=<q>&restrict_sr=on` ——無 Reddit 之 JS challenge，果潔。別的 instance：redlib.perennialte.ch 等。
- ✅ **Priviblur**（Tumblr 前端）——`https://priviblur.pussthecat.org/search/<q>` ——通。
- ❌ **SearXNG （searx.be、yewtu.be Invidious）**——多有 antibot 503（unixfox 之驗證頁）。searx.tiekoetter 頁載然 GET 搜索轉向首頁，不可靠。

通則：公共镜像（Nitter、Redlib、Invidious、SearXNG）**好壞隨時變**。一 instance 死則換一個；可於 github.com/zedeus/nitter、各 instance uptime 頁尋活者。

**其他佳始點（均試通）：**

- ✅ **Wikipedia**——`https://en.wikipedia.org/w/index.php?search=<q>` ——背景、定義、引源之樞。
- ✅ **Lobsters**——`https://lobste.rs/search?q=<q>&what=stories&order=relevance` ——技術向論壇，優質鏈。
- ✅ **Stack Exchange API**——`https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=<q>&site=stackoverflow` ——返 JSON，技術 QA。**首選**（無 challenge、潔）。
- ✅ **Stack Overflow／Stack Exchange 網頁**——`https://stackoverflow.com/questions?tab=Newest`、`https://stackexchange.com/`——**今亦通**。彼行 Cloudflare「先 403 後轉」之關：首返 403 挑戰頁，指紋過則轉真頁。yousoro_browse 候其自解，故通。（然結構化查詢仍以上之 API 為佳。）
- ✅ **Marginalia**——`https://search.marginalia.nu/search?query=<q>`——**今通**（昔超時，今返真果）。獨立索引，偏長文、舊網、非商業之頁，異於主流引擎，覓冷僻源佳。

**JSON／API 端點（均試通，優於爬 HTML）：**

- ✅ **Wikipedia API**——`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=<q>&format=json` ——比 HTML 潔。
- ✅ **GitHub API**——`https://api.github.com/search/repositories?q=<q>&sort=stars` ——返 JSON；total_count、full_name、stars 等。未認證限速約 10／分。
- ✅ **arXiv API**——`https://export.arxiv.org/api/query?search_query=all:<q>&max_results=<n>` ——返 Atom XML。
  ❗ **空格被拆為 OR**；片語用 `+` 連或引號包之（如 `all:%22local+llm%22`）。
- ✅ **npm registry**——`https://registry.npmjs.org/-/v1/search?text=<q>&size=<n>` ——返 JSON，包發現。
- ❌ **PyPI 搜索**——`pypi.org/search` 遭 CAPTCHA（Client Challenge）。已知包名則用 `https://pypi.org/pypi/<name>/json`。

## 工具比較 (Tool Comparison)

| 工具 | 引擎 | 優勢 | 適用場景 |
|------|------|------|----------|
| `yousoro_browse` | Chromium (Playwright + JS patches) | 快速、輕量、處理 Cloudflare 403-then-redirect | 一般瀏覽、Cloudflare 挑戰頁 |
| `screenshot_url` | Chromium（同上之掩飾） | JS 盡行而截其貌，書 PNG 於檔（不返 base64） | 覷 UI、驗版式、局中之頁 |
| `detect_ui_elements` | ONNX (onnxruntime-node) | 求 UI 諸元之框（x,y,w,h），俾裁而察 | 定位、裁片、驗佈局 |
| `cloak_browse` | Chromium (CloakBrowser C++ patches) | **reCAPTCHA v3 (0.9 分)**, TLS 指紋偽造，行為模擬 | reCAPTCHA v3, Turnstile, 行為檢測 |

**選擇指南：**
- **一般網站 / Cloudflare**: `yousoro_browse` (最快)
- **難搞的 WAF (DataDome, PerimeterX)**: `cloak_browse`。此匣無 Firefox 之途，故無他引擎可換；不過則另尋一源。
- **reCAPTCHA v3 / Turnstile / 行為檢測**: `cloak_browse` (唯一能過 reCAPTCHA v3 的免費方案)
- **一具既敗**: 此匣唯 Chromium 二途（yousoro／cloak），且前者已自升後者。二皆敗則**另尋一源**，勿更端。

通則：多數 Cloudflare「Just a moment」瞬擋今由 yousoro_browse 自過（Google Chrome 指紋、真 GPU、候其自解）。此類站行「**先 403 後轉**」之關——首返 403 挑戰頁，指紋過則轉真頁；故初之 403 非真擋，工具候其自解，過則以 200 論。然**圖形 CAPTCHA（Mojeek）、Google 之 `/sorry/` 速率擋、與最硬之 managed challenge（find.4chan.org）仍不得過**——此非指紋之事，乃須解謎或換 IP。若一源重試後仍 `blocked: true`，則另尋一源，勿捶之。

**今 `yousoro_browse` 遭擋則自升 CloakBrowser**（見上），故所見之 `Blocked: true`，乃二引擎皆敗之果，非未試最強者也。

**重難點突破：**
- **reCAPTCHA v3**: 唯 `cloak_browse` 可望過之。匣中乃免費版 v146，非 Pro，故未必得手。
- **Cloudflare Turnstile**: `yousoro_browse` (403-then-redirect 處理), `cloak_browse` (C++ 級別) 均可。
- **DataDome / PerimeterX**: 試 `cloak_browse`；此二者最硬，常不得過，宜早改源。
- **行為檢測 (Mouse/Keyboard)**: `cloak_browse` 的 `humanize=true` 參數模擬真實人類行為。

2. **讀且集。**每頁：
   - 讀頁文。**若已答，止而報**——引其 URL。
   - 未答，則集鏈（`extract="a" extract_attr="href"`）。

3. **評候選。**每 `(text, url)` 依對目標之切評之：
   - 錨字含問之要詞 → 高
   - URL 徑似文章／story／文檔（`/article/`、`/story/`、`/blog/`、含日之 slug、`/docs/`）→ 升
   - 明非內容（login、signup、privacy、terms、share、`mailto:`、外社交、tag／類索引）→ 棄
   - 已訪 → 棄

4. **循。**訪首 **2–3** 評鏈。自第二步復始。

5. **止之條（皆守之）：**
   - 得答 → 報之。**恆引確之 URL。**
   - **深限：自種 3 跳。**
   - **算限：常問約 8–10 取頁。**若達限而無答，報所得、最佳之緒、並言答未確。勿默續行。
   - 連二頁無新切鏈 → 退，試次佳未探之候選，或另一種。

存**已訪 URL** 與**未探之善候選**之短列，俾可退而勿環。

## 報

- 首陳答。
- **每述引其所出之 URL。**若合數頁而成，列之。
- 若遭擋或不決，直言之，並列所得最佳之緒。

## 陷

- **勿於何處手改 `Accept` 頭**——某站（Reddit）返削之三項 fallback。yousoro_browse 已避此。
- feed（Reddit、鏡）需 `scroll` 以載首數項之外。
- `extract` 返 **innerText**；唯 `extract_attr` 返 URL。集鏈**必**傳 `extract_attr="href"`。
- IP 之擋乃每站之限速——若 `blocked: true` 重試（含自升 CloakBrowser）後仍持，則另尋一源，勿捶之。
- 擇內容域之 selector（`article a`、`main a`）勝裸 `a`，以減候選集之 nav／樣板之雜。
