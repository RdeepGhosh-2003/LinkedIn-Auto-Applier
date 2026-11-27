# 📜 LinkedIn Auto-Applier — Official Changelog & Release Ledger

This document serves as the permanent chronological reference for all updates, features, architectural decisions, and bug fixes implemented in the **LinkedIn Auto-Applier** browser extension.

---

## 📌 Release Summary Table

| Version | Date & Timestamp | Type | Key Highlights |
|---|---|---|---|
| **`v1.2.4`** | 2026-11-27 16:05 IST | **Post-Submit Confirmation Cross Dismiss & Sequential Card Resumption** | Fixed `"Application sent"` post-submit popup staying open and blocking Page 1 traversal: `FormFiller.closeModal()` now clicks the top-right `X` cross button (`aria-label="Dismiss"`, `data-dialog-dismiss`, `.artdeco-modal__dismiss`, or top-right icon button) before falling back to `"Done"`, ignores transient `opacity: 0` animations, and `executeEasyApplyFlow()` awaits `waitAndCloseEasyApplyModals()` up to 7.5s until all dialogs clear; rewrote `crawlCurrentPage()` to guard against open modals before every card and re-query live `getRenderedJobCards()` sequentially one job at a time (fixing detached nodes, colliding title early-returns in `waitForJobDetails()`, and false window-height `isAtBottom` exits that jumped straight to Page 2). |
| **`v1.2.3`** | 2026-11-27 15:40 IST | **Live LinkedIn SDUI (`/jobs/search-results/` & Native `<dialog>`) Full Alignment** | Aligned card discovery, right-pane isolation, pagination, global search, and Easy Apply modal automation with LinkedIn's live React Server-Driven UI (SDUI): discovers `<div role="button" componentkey="job-card-component-ref-<id>">` cards inside `SearchResultsMainContent`, isolates `SemanticJobDetails` / UUID `lazy-column` right pane, handles both `<a>` and `<button>` external Apply + `"Save the job"` native buttons, supports sibling `Next` button outside `ul[data-testid="pagination-controls-list"]`, transitions `/search/results/all/` via `"Show all"` / `"Filter by Jobs"`, and supports native `<dialog data-testid="dialog">` (`EasyApply` screen + `Discard` confirmation + grouped radios). |
| **`v1.2.2`** | 2026-11-27 12:45 IST | **Full End-to-End Reliability Fix (Easy Apply Crashers, Details Sync, Filter-Pill Conflict & SDUI Support)** | Fixed critical `SyntaxError` crash in `FormFiller.closeModal()` (removed invalid jQuery `:contains("Done")` selector) and React `useId()` colon ID crashes (`:r0:`, `:r1:`) that caused submitted applications to throw instead of recording `Applied` and left modals stuck open; stopped `inspectApplyButton` and `waitForJobDetails` from matching `<main>` and clicking the top `[Easy Apply]` search filter pill on non-Easy-Apply jobs; added right-pane SDUI structural discovery + genuine job switch waiting so stale previous-job details aren't inspected; restored safe raw `href*="currentJobId="` detection and `[data-view-name="job-card"]` SDUI fallback; added `getValidationErrors` + `getStepSignature` + numeric extraction + required checkbox handling in `FormFiller`; fixed `isJobAlreadyApplied` false-positives (`Applied Materials`), `popup.js` `0` setting falsy bug, `background.js` launch log wiping race, and `runCrawlLoop` launch mutex. |
| **`v1.2.1`** | 2026-11-07 12:35 IST | **Eliminate Job ID URL Inheritance & Ensure Incremental One-by-One Card Scanning** | Resolved critical issue where the crawler skipped all cards on Page 1 and immediately jumped to Page 2. Discovered root cause: `extractCardJobId` previously queried `a.href` which resolved relative links/anchor tags (`<a href="#">`) against `window.location`, causing EVERY job card on the page to inherit the active URL's `currentJobId=4486208875` and silently skip as `already_processed`; removed generic element `id` attribute matching to prevent ember IDs (`ember123456`) from being parsed as job IDs; restricted href parsing strictly to `a.getAttribute('href')` on job links; added `detectCurrentPageNumber()` to dynamically bind session progression to the current search URL parameter (`start=25` $\rightarrow$ Page 2); decreased scroll increments to 400px with 1200ms DOM settling to guarantee all listings are scanned one by one. |
| **`v1.2.0`** | 2026-11-06 18:10 IST | **Survey Filtering, Auto-Scroll to Top & Resilient Pagination Fallback** | Filtered out in-feed feedback surveys ("Are these results helpful?"), ads, and upsells from candidate job cards by requiring valid numeric job IDs or job view links; added `scrollListToTop()` to guarantee scanning begins at top of search results and mounts all virtualized DOM cards; implemented dual-strategy pagination resolver that targets both numbered page buttons (`1 2 3 Next >`) and scoped Next buttons across all modern LinkedIn routes. |
| **`v1.1.9`** | 2026-11-06 17:55 IST | **Resilient Invariant-Based Card Detection & Pagination Scoping** | Completely resolved 0-scanned issue where extension failed to detect job cards on modern `/jobs/search-results/` routes. Implemented universal anchor invariant discovery (`a[href*="/jobs/view/"]`, `a[href*="currentJobId="]`) to discover cards regardless of React/CSS-grid layout changes; introduced `isElementVisible` that safely handles `display: contents` (which rendered `offsetWidth == 0`); upgraded `extractCardJobId` to extract numeric job IDs from URNs, attributes, and URLs; strictly scoped `navigateToNextPage()` to `.artdeco-pagination` to eliminate false page navigation clicks on top-bar navigation elements. |
| **`v1.1.8`** | 2026-11-06 16:35 IST | **Fix Auto-Apply Engine, Modal Flow & Modern Selectors** | Resolved issue where crawler exited immediately with "No further pages found" and failed to apply; replaced fragile details pane scope (which fell back to `.jobs-description__content` missing the top card & Easy Apply button) with true details pane detection (`.scaffold-layout__detail`, `main.scaffold-layout__main`); fixed card title extraction prioritizing card title link to prevent capturing generic `<h2>About the company</h2>`; made Easy Apply button inspection resilient across all modern LinkedIn variations; removed synthetic `preventDefault()` that blocked React card selection; added smart screening question defaults for experience, notice period, and work authorization; isolated session processed IDs so fresh launches evaluate all listings. |
| **`v1.1.7`** | 2026-09-17 22:30 IST | **Elimination of Flawed Container Pre-Check** | Removed fragile `listCheck` querySelector that looked for 3 hardcoded container class names, which caused the crawler to falsely report "No search list container found after 3 attempts" and prematurely skip from page 1 to 2 to 3; replaced with direct DOM card detection (`div.job-card-container`, `div[data-job-id]`, `[data-occludable-job-id]`); enhanced `getJobListContainer()` with parent element traversal from rendered cards; synchronized container scrolling with `card.scrollIntoView()`. |
| **`v1.1.6`** | 2026-09-17 21:45 IST | **Progressive Lazy-Load Page Scanning** | Fixed critical virtualized scrolling issue where the crawler only evaluated the initial 6–7 visible cards per page before prematurely clicking Next; implemented `crawlCurrentPage()` progressive scroll loop that traverses the container down chunk by chunk, loading and processing all ~25 jobs per page; added dynamic `getJobListContainer()` resolver and pagination fallback selector; guaranteed full 100% scanning coverage across all pages (e.g. all 332 results across 14 pages). |
| **`v1.1.5`** | 2026-09-17 21:30 IST | **Navigation Guard & Infinite Loop Fix** | Prevented full-page browser navigation to `/jobs/view/` by targeting card containers instead of `<a>` anchor tags; added `event.preventDefault()` guard in `triggerClick`; implemented standalone job page auto-detection with self-healing redirect to search query; eliminated infinite "Waiting for LinkedIn job listings to load..." loop; prioritized active LinkedIn window tab in background launcher; added VP/Executive title skip detection. |
| **`v1.1.4`** | 2026-09-11 23:55 IST | **Calculation Fix & Concurrency Mutex** | Resolved asynchronous storage race condition that caused Scanned metric drift; eliminated separate premature `scanned: 1` messages in favor of atomic updates; introduced Promise queue mutex for background storage writes; added `already_applied` category; made drop-off card scrollable (`max-height: 185px; overflow-y: auto`) to prevent clipped bars; added automated self-healing reconciliation for past records. |
| **`v1.1.3`** | 2026-09-11 17:05 IST | **Location Matcher Upgrade** | Enabled countrywide matching for `targetLocation: "India"` / `"All India"` so Indian tech hub cities (Bengaluru, Pune, Mumbai, Delhi NCR, Hyderabad) are not falsely skipped; added Delhi/NCR/Gurgaon/Gurugram/Noida bidirectional alias resolution. |
| **`v1.1.2`** | 2026-09-11 16:50 IST | **Core Accounting & Opportunity Protection** | Auto-saves incomplete LinkedIn Easy Apply applications to Saved Jobs with reason `⚠️ Incomplete: [Reason]`; ensures `Scanned = Applied + Saved + Skipped` is always 100% mathematically balanced; styles manual-review jobs with prominent coral badge in Saved tab. |
| **`v1.1.1`** | 2026-09-11 16:30 IST | **UI & Spacing Optimization** | Equalized 6-tab navigation layout across 520px body; eliminated empty height void in Filter Drop-off Breakdown (`height: auto; max-height: 165px`); responsive auto-sizing on logs history table (`min-height: 110px; max-height: 215px`); skip metric reconciliation in drop-off analytics. |
| **`v1.1.0`** | 2026-09-11 16:00 IST | **Major Feature Suite** | Dedicated `📊 Logs` tab with Daily, Weekly, Monthly, and Yearly rollups; Screening Q&A Bank Manager with tag badges and edit/delete modal; Filter Drop-off Analytics breakdown; ⚡ Easy Apply Only Mode; 🏢 Blocked Companies Blacklist; 🔔 Synthesized Web Audio API Chimes; 🔄 Multi-Role Search Queue. |
| **`v1.0.0`** | 2026-09-10 20:50 IST | **Production Release** | Autonomous multi-step LinkedIn Easy Apply form filler, AI Gig & Annotation Spam Shield, Strict Job Title Relevance Filter, Strict Location Matcher, Salary Floor Evaluator, Experience Cutoff Evaluator, LinkedIn Native [Save] integration, and Follow Company auto-uncheck. |

---

## 🔍 Detailed Version Records

### `v1.2.4` — Post-Submit Confirmation Cross Dismiss & Sequential Card Resumption
- **Date**: November 27, 2026 (16:05 IST)
- **Files Modified**: `scripts/applier.js`, `scripts/form-filler.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Fixed:**
  1. **❎ Top-Right Cross (`X`) Dismiss & Confirmation Wait (`scripts/form-filler.js`, `scripts/applier.js`)**: LinkedIn's `"Application sent"` (`Your application was sent to ...`) dialog often mounts after >2.2s and stays open behind `crawlCurrentPage()`, causing subsequent cards to be blocked or skipped behind the inert overlay. Updated `FormFiller.closeModal()` to prefer the top-right `X` cross button (`button[data-dialog-dismiss]`, `.artdeco-modal__dismiss`, `[aria-label="Dismiss"]`, or top-right header icon button) before falling back to `"Done"`, ignore animation `opacity: 0` fade-in delays, and added `waitAndCloseEasyApplyModals()` so `executeEasyApplyFlow()` never returns until `"Application sent"` is closed and cleared.
  2. **📋 Live Sequential Resumption Without Early Page-2 Jumps (`scripts/applier.js`)**: `crawlCurrentPage()` now checks `FormFiller.hasOpenModal()` before each card and re-queries `getRenderedJobCards()` fresh after every job instead of caching stale DOM node references across post-apply React re-renders; hardened `waitForJobDetails()` against colliding job titles (`Data Analyst` -> `Data Analyst`) when a different numeric `jobId` is shown in the right pane; prevented window-level `scrollHeight === innerHeight` false `isAtBottom` exits in SDUI split-column view.

### `v1.2.3` — Live LinkedIn SDUI (`/jobs/search-results/` & Native `<dialog>`) Full Alignment
- **Date**: November 27, 2026 (15:40 IST)
- **Files Modified**: `scripts/applier.js`, `scripts/form-filler.js`, `scripts/fuzzy-matcher.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Fixed:**
  1. **🃏 Live SDUI Left-Rail Job Card Discovery (`scripts/applier.js`)**: LinkedIn `/jobs/search-results/` replaced `a[href*="/jobs/view/"]`, `data-job-id`, and `data-view-name="job-card"` with `<div role="button" componentkey="job-card-component-ref-<JOB_ID>">` inside `div[data-testid="lazy-column"][componentkey="SearchResultsMainContent"]` (where the only nested `<button>` is Dismiss and titles live in `<p><span aria-hidden="true">`). Added Tier 0 SDUI card discovery, componentkey ID extraction, dismiss-safe card clicking (`selectJobCard`), and left-pane `LazyColumn` scroll targeting (`getJobListContainer()`).
  2. **📄 SDUI Right Pane & External/Save Controls (`scripts/applier.js`)**: Isolated `[data-sdui-screen*="SemanticJobDetails"]` / UUID `lazy-column` containers, extracted title (`a[href*="/jobs/view/"]`), company (`a[href*="/company/"]`), and `India · X ago` location lines, detected both `<a aria-label="Apply on company website">` (unwrapping `/safety/go/?url=`) and `<button aria-label="Apply on company website">`, added `Save the job` selector, avoided clicking bottom `"Show more about the company"` inside `expandJobDescription()`, and guarded `/jobs/view` redirect against active SDUI SPA modal overlays.
  3. **➡️ Sibling `Next` Button Pagination & Global Search `"Jobs"` Tab (`scripts/applier.js`)**: Targeted `ul[data-testid="pagination-controls-list"].parentElement` so both numbered `pagination-indicator-*` buttons and sibling `button[data-testid="pagination-controls-next-button-visible"]` are discovered; added `/search/results/all/` detection for `"Show all"` Jobs link and `"Filter by Jobs"` label/checkbox.
  4. **🪄 Native `<dialog>` Easy Apply Automation (`scripts/form-filler.js`, `scripts/fuzzy-matcher.js`)**: Updated `getModal()` and `closeModal()` for `<dialog data-testid="dialog">` (`data-sdui-screen*="EasyApply"`, `data-dialog-dismiss`, `"Discard"` confirmation flow) and grouped multi-question radio buttons by `name`/`fieldset`/`[role="radiogroup"]` in fallback modal container mode.

### `v1.2.2` — Full End-to-End Reliability Fix (Easy Apply Crashers, Details Sync, Filter-Pill Conflict & SDUI Support)
- **Date**: November 27, 2026 (12:45 IST)
- **Commits**: `fix(core): v1.2.2 - eliminate Easy Apply modal CSS selector crashes, fix details pane sync and filter-pill conflict, harden SDUI scanning`
- **Files Modified**: `scripts/applier.js`, `scripts/form-filler.js`, `scripts/fuzzy-matcher.js`, `scripts/background.js`, `popup/popup.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Fixed:**
  1. **💥 Eliminated Fatal Modal Selector & React `useId()` Crashes (`scripts/form-filler.js`, `scripts/fuzzy-matcher.js`)**: Removed invalid `:contains("Done")` pseudo-selector in `closeModal()` (which threw `DOMException` on every submission and prevented `Applied` recording) and escaped all `cb.id` / `radio.id` queries via `cssEscape()` so React `:r0:` / `:r1:` IDs never crash `uncheckFollowCompany()` or `dispatchReactRadio()`.
  2. **🛑 Prevented Clicking Top `[Easy Apply]` Search Filter Pill (`scripts/applier.js`)**: Removed `main.scaffold-layout__main` and document-wide `main button` fallbacks from `getPane()` / `inspectApplyButton()`, which previously matched the top search filter pill on every external-apply listing. Added strict `isInsideFilterOrChrome()` guards plus SDUI right-pane structural discovery (`getDetailsPane()`).
  3. **🔄 Stale Right-Pane Synchronization (`scripts/applier.js`)**: `waitForJobDetails()` now waits until the URL `currentJobId` or right-pane job heading actually switches to the newly selected card before reading descriptions or clicking Apply, eliminating stale-card evaluations.
  4. **📝 Form Filler Smart Type & Checkbox Handling (`scripts/form-filler.js`)**: Fixed mixed-container `continue` bug after radios, added required consent/agreement checkbox handling, extracted clean numbers for numeric inputs (e.g., notice period `"15"` from `"Immediate to 15 Days"`), translated numeric Q&A hits into `"Yes"`/`"No"` on boolean radios/selects, and added `getValidationErrors()` + `getStepSignature()` so stalled steps cleanly close the modal instead of leaving it blocking subsequent cards.
  5. **🔍 SDUI Card Discovery, Safe Links & Scroller Fixes (`scripts/applier.js`)**: Re-enabled raw `a[href*="currentJobId="]` discovery (`getAttribute('href')` only), supported SDUI `[data-view-name="job-card"]` containers, fixed `getJobListContainer()` so non-scrolling wrappers aren't returned, prevented false `"Applied"` matches on companies like `"Applied Materials"`, avoided `target="_blank"` card links, and added `isLaunching` lock.
  6. **⚙️ Global Search -> Jobs Tab Transition, Full Description Expansion (`... more`) & Accurate LPA Salary Parsing (`scripts/applier.js`, `popup/popup.js`, `scripts/background.js`)**: Automatically clicks the `'Jobs'` pill when landing on LinkedIn global search (`/search/results/all/`), clicks `... more` / `See more` in job descriptions BEFORE filtering so full requirements/salary are read, parses decimal `LPA`/`K` salaries from pills and descriptions, fixed numeric `0` settings (`userYearsExp: 0`, `minMonthlySalary: 0`) being overridden by `||` fallbacks, fixed `sessionLogs: []` clearing initial launch logs, and deduplicated `appliedJobs` entries.

### `v1.2.1` — Eliminate Job ID URL Inheritance & Ensure Incremental One-by-One Card Scanning
- **Date**: November 7, 2026 (12:35 IST)
- **Commits**: `fix(crawler): v1.2.1 - eliminate job ID url inheritance, prevent silent skips, and ensure sequential scanning`
- **Files Modified**: `scripts/applier.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **🚫 Eliminated `window.location` Query String Inheritance**: Fixed critical flaw in `extractCardJobId()` where inspecting `a.href` on non-job anchors (such as `<a href="#">` or logo links) resolved to the page's current URL (`currentJobId=4486208875`). This previously caused all 25 job cards on the page to resolve to the same ID, causing cards 2 through 25 to be silently skipped as `already_processed`. Now strictly uses `a.getAttribute('href')` on valid job links (`a.job-card-list__title--link`, `a[href*="/jobs/view/"]`).
  2. **🚫 Removed Generic Element `id` Parsing**: Eliminated `card.getAttribute('id')` regex scanning which previously matched Ember/React internal IDs (e.g. `ember1234567`) on feedback survey widgets and non-job wrappers.
  3. **🎯 Dynamic Page Number Resolution**: Added `detectCurrentPageNumber()` which computes the true active page from URL query parameters (`start=25` $\rightarrow$ Page 2, `start=50` $\rightarrow$ Page 3), ensuring pagination transitions accurately reflect browser state.
  4. **🔄 Smooth Incremental 400px Scrolling & DOM Mount Timing**: Adjusted container and window scroll increments to 400px with 1200ms sleep, guaranteeing LinkedIn's virtual DOM has adequate time to render and mount every listing before advancing.

### `v1.2.0` — Survey Filtering, Auto-Scroll to Top & Resilient Pagination Fallback
- **Date**: November 6, 2026 (18:10 IST)
- **Commits**: `fix(crawler): v1.2.0 - filter in-feed surveys, reset scroll to top on page start, and dual-strategy pagination`
- **Files Modified**: `scripts/applier.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **🚫 Filter Out Non-Job In-Feed Surveys & Banners**: Added `isNonJobElement()` check to `getRenderedJobCards()`. Elements containing feedback questions (e.g. `"Are these results helpful?"`), Premium promos, or job alert toggles that lack job view anchors or job IDs are now strictly ignored, preventing non-job survey items from being evaluated or counted as jobs.
  2. **🔝 Mandatory Scroll-to-Top on Page Start**: Added `scrollListToTop()` at the start of `runCrawlLoop()` and `crawlCurrentPage()`. This resets both the container and `window` scroll positions to `0`, ensuring that virtualized listings at the top of the search page (which are unmounted when scrolled to the bottom) are mounted into the DOM and scanned.
  3. **🔢 Multi-Strategy Next Page & Numbered Button Pagination**: Enhanced `navigateToNextPage(currentPageNum)` to support LinkedIn's modern `1 2 3 Next >` navigation. Strategy 1 queries pagination containers, and Strategy 2 falls back to a document-wide search scoped strictly within `main` and search results (excluding header, messaging overlays, modals, and the details pane). It can click either the target page number (e.g., page 2) or the `"Next >"` button.

### `v1.1.9` — Resilient Invariant-Based Card Detection & Pagination Scoping
- **Date**: November 6, 2026 (17:55 IST)
- **Commits**: `fix(crawler): v1.1.9 - resilient invariant-based job card detection, display:contents visibility check, and scoped pagination`
- **Files Modified**: `scripts/applier.js`, `scripts/form-filler.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **🎯 Universal Anchor-Based Job Card Discovery**: Replaced rigid class-only container queries with an invariant-based two-tier discovery algorithm in `getRenderedJobCards()`. Tier 1 inspects all job anchors (`a[href*="/jobs/view/"]`, `a[href*="currentJobId="]`, `a.job-card-list__title--link`, `a.job-card-container__link`) inside the left rail search results list (excluding the right details pane and top navigation), resolving upward to the enclosing card container. Tier 2 provides classic and modern class container fallbacks (`[data-occludable-job-id]`, `div.job-card-container`, `div[data-job-id]`).
  2. **👁️ `isElementVisible` Helper for `display: contents`**: Replaced rigid `offsetWidth > 0 && offsetHeight > 0` checks with a comprehensive `isElementVisible()` function. Elements styled with `display: contents` (which LinkedIn extensively uses on wrappers and list items) have zero layout box dimensions (`offsetWidth == 0`), which previously discarded 100% of rendered job cards. The new function inspects child elements, bounding rectangles, client rects, and computed visibility styles.
  3. **🔢 Robust Numeric Job ID Extraction**: Rebuilt `extractCardJobId()` to extract pure 6-to-14 digit IDs via regular expressions (`/\d{6,14}/`) from `data-job-id`, `data-occludable-job-id` (including `urn:li:fsd_jobPosting:...`), `data-entity-urn`, `/jobs/view/{id}`, and `currentJobId={id}` query parameters.
  4. **🔒 Strictly-Scoped Pagination Navigation**: Scoped `navigateToNextPage()` strictly to pagination containers (`.artdeco-pagination`, `[aria-label*="pagination" i]`). Completely eliminated unscoped document queries (`button[aria-label*="next"]`, `[aria-current="true"]`) which previously clicked top navigation bar items (such as the Messaging icon or carousel arrows), falsely triggering "Navigating to next page of results...".
  5. **✨ Form Filler Element Visibility Alignment**: Upgraded `FormFiller.getModal()`, `FormFiller.checkCaptcha()`, and `FormFiller.findActionButtons()` to utilize `isVisible()`, ensuring modals and action buttons with dynamic CSS styling are cleanly recognized.

### `v1.1.8` — Fix Auto-Apply Engine, Modal Flow & Modern Selectors
- **Date**: November 6, 2026 (16:35 IST)
- **Commits**: `fix(crawler): v1.1.8 - fix details pane scope, card title extraction, easy apply detection, and screening form filler`
- **Files Modified**: `scripts/applier.js`, `scripts/form-filler.js`, `scripts/background.js`, `popup/popup.js`, `popup/popup.html`, `data/default_profile.json`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **🎯 Details Pane Scoping & Top Card Protection**: Fixed `waitForJobDetails` and `getJobDetailsPane` so the right column container (`.scaffold-layout__detail`, `main.scaffold-layout__main`) is properly targeted instead of falling back to `.jobs-description__content`. This ensures the top card with the official **Easy Apply** button, company name, and badges are always visible to the inspector.
  2. **🏷️ Accurate Card Title Extraction**: Job titles are now extracted directly from the left rail card's anchor title link first, preventing generic headings such as `<h2>About the company</h2>` from overriding the true title and failing the title relevance filter.
  3. **⚡ Resilient Easy Apply Button Inspection**: `inspectApplyButton` now queries both the details pane top card and document fallbacks, matching `.jobs-apply-button`, `button.jobs-apply-button--top-card`, and text-based triggers across all modern LinkedIn variations.
  4. **🖱️ Clean React Event Dispatching**: Removed synthetic `event.preventDefault()` on card anchor tags so LinkedIn's React router successfully switches jobs and renders details upon selection.
  5. **🤖 Smart Screening Question Auto-Fillers**: Added automatic sensible fallbacks for common unmapped screening questions (years of experience, notice period, expected salary, relocation, work authorization) in `FormFiller.fillCurrentStep`, eliminating unnecessary pauses and stalls.
  6. **🔄 Session Processed ID Isolation**: When a fresh session is started via "Start Auto-Apply", `processedJobIds` is initialized as empty so previously scanned listings from stopped sessions are evaluated cleanly, while permanently honoring truly applied listings from `appliedJobs` and LinkedIn native badges.
  7. **🌐 Robust Location & Nationwide Matching**: Defaulted target location to nationwide India with multi-city token resolution so jobs in Hyderabad, Bengaluru, Pune, Delhi NCR, and remote listings are not prematurely skipped.

### `v1.1.7` — Elimination of Container Pre-Check & Direct Card Detection
- **Date**: September 17, 2026 (22:30 IST)
- **Commits**: `fix(crawler): v1.1.7 - eliminate fragile listCheck pre-check, detect job cards directly, traverse scroll parent from card`
- **Files Modified**: `scripts/applier.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **🚫 Removal of Flawed `listCheck` Pre-Check**: Completely removed the hardcoded `listCheck` querySelector (`.jobs-search-results-list, .scaffold-layout__list-container, div[data-view-name="job-search-results-list"]`). If LinkedIn used slightly different wrapper classes, `listCheck` evaluated to `null`, logged `"No search list container found after 3 attempts"`, and prematurely jumped across pages 1 $\rightarrow$ 2 $\rightarrow$ 3 without scanning cards.
  2. **🃏 Direct Card Presence Verification**: Replaced container pre-checking with direct DOM card detection (`div.job-card-container`, `div[data-job-id]`, `[data-occludable-job-id]`, `li.jobs-search-results__list-item`). As long as job cards are visible on the screen, the crawler immediately begins scanning.
  3. **🧬 Ancestor Traversal Container Discovery**: `getJobListContainer()` now inspects any visible card and traverses upward through its parent chain to find the true scrolling ancestor (`scrollHeight > clientHeight && clientHeight > 200`), ensuring 100% compatibility with all past, present, and future LinkedIn layouts.
  4. **🔄 Dual-Action Scroll Sync**: During chunk-by-chunk scrolling, both the scrollable container and the last visible card (`lastCard.scrollIntoView({ block: 'end' })`) are triggered simultaneously, guaranteeing LinkedIn's virtual list observer renders the next batch of cards.

### `v1.1.6` — Progressive Lazy-Load Page Scanning & Full Page Coverage
- **Date**: September 17, 2026 (21:45 IST)
- **Commits**: `fix(crawler): v1.1.6 - implement progressive lazy-load scroll crawler to scan all 25 jobs per page instead of only the top 6`
- **Files Modified**: `scripts/applier.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **📜 Complete On-Page Virtual Scroll Crawling (`crawlCurrentPage`)**: Replaced single-pass query logic with an incremental scroll-and-crawl loop. On each page, the crawler processes all currently visible cards, scrolls down the list container by 550px, waits for LinkedIn's virtual DOM to render the next chunk, and repeats until reaching the bottom.
  2. **💯 100% Job Coverage per Page**: Instead of scanning only the first 6–7 initially rendered cards and prematurely navigating to the next page, the crawler now systematically inspects all ~25 jobs on every page (e.g. scanning all 332 results on a 14-page search instead of stalling at 93).
  3. **🎯 Dynamic Container Resolver (`getJobListContainer`)**: Dynamically discovers the active scroll container across `.jobs-search-results-list`, `.scaffold-layout__list-container`, `.scaffold-layout__list`, or searches upward from card elements, guaranteeing reliable scrolling regardless of LinkedIn layout updates.
  4. **🔄 Scroll-to-Top Page Reset**: Whenever navigating to a new search results page, the crawler resets `listContainer.scrollTop = 0`, ensuring card 1 through 7 are immediately mounted at the top before progressive scrolling begins.
  5. **🧭 Resilient Pagination Fallback**: Enhanced `navigateToNextPage()` with page indicator siblings and numbered button fallbacks (`button[aria-label="Page N"]`), ensuring pagination always advances smoothly.

### `v1.1.5` — Navigation Guard, Infinite Loop Prevention & Tab Targeting
- **Date**: September 17, 2026 (21:30 IST)
- **Commits**: `fix(crawler): prevent full-page navigation on card click, auto-redirect standalone /jobs/view/ pages, eliminate infinite wait loop, prioritize active tab`
- **Files Modified**: `scripts/applier.js`, `scripts/background.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **🛡️ <a> Anchor Navigation Shield**: Refactored card inspection click targeting. Instead of clicking anchor elements (`a.job-card-list__title--link`) which triggered the browser's native URL navigation to `/jobs/view/<id>`, the crawler now selects the card container (`.job-card-container`, `.job-card-list__entity-lockup`).
  2. **🛑 Synthetic `triggerClick` Guard**: Enhanced `triggerClick` to detect anchor tags and call `event.preventDefault()`, strictly prohibiting native tab navigation away from `/jobs/search/` while permitting LinkedIn's single-page app framework to update the right-side details panel.
  3. **🩹 Standalone Page Auto-Detection & Recovery**: If the extension finds itself on a standalone `/jobs/view/<id>` page (e.g. from manual navigation or deep links), it automatically detects `window.location.pathname.includes('/jobs/view')`, logs an explanatory notice, and smoothly re-navigates the tab back to the active search query.
  4. **🔄 Infinite Wait Loop Elimination**: Replaced the unbounded `cards.length === 0` loop with an `emptyWaitCount` retry counter. If cards are missing for 3 checks (7.5s), it gracefully attempts next page navigation or queue progression instead of hanging indefinitely.
  5. **🎯 Active Tab Prioritization**: `background.js` now inspects the current window's active tab first (`chrome.tabs.query({ active: true, currentWindow: true })`). If a LinkedIn tab is already focused, it targets that exact tab rather than an arbitrary background LinkedIn tab.
  6. **👔 Vice President (VP) Role Filtering**: Added `vp` and `vice president` regex matching to both `parseExperienceRequirement` and the Seniority Tag evaluator, ensuring executive and VP level roles are cleanly classified and filtered.

### `v1.1.4` — Calculation Fix, Concurrency Mutex & Drop-Off Card Scroll
- **Date**: September 11, 2026 (23:55 IST)
- **Commits**: `fix(math): eliminate async storage race condition, balance scanned metrics, add already_applied skip reason, and make drop-off card scrollable`
- **Files Modified**: `scripts/applier.js`, `scripts/background.js`, `popup/popup.js`, `popup/popup.css`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **⚖️ Elimination of Storage Race Condition**: Fixed a critical race condition where inspecting a job dispatched `{ scanned: 1 }` and immediately afterwards dispatched `{ skipped: 1 }`, causing the second asynchronous `chrome.storage.local.get` to read stale storage before the first completed writing, silently dropping scanned counts.
  2. **🔒 Promise Queue Mutex (`statsUpdateQueue`)**: Wrapped all background stats updates in a sequential promise chain so concurrent updates never race or overwrite each other.
  3. **📐 Mathematical Invariant**: Enforced `scanned = applied + saved + skipped` at the storage layer, ensuring 100% mathematical balance at every instant across all UI views.
  4. **📋 Explicit `already_applied` Category**: Jobs previously applied to on LinkedIn are now explicitly logged under `reason: 'already_applied'` (`📋 Already Applied (LinkedIn)`) instead of generic unclassified skips.
  5. **📜 Scrollable Drop-off Breakdown**: Updated `.dropoff-container` with `max-height: 145px; overflow-y: auto;` and sleek custom scrollbars, ensuring all categories are viewable without clipping.
  6. **🩹 Self-Healing Data Reconciliation**: Added automatic reconciliation on startup and popup load that repairs past historical records so `scanned` matches `applied + saved + skipped`.

### `v1.1.3` — Countrywide India & City Alias Location Matching
- **Date**: September 11, 2026 (17:05 IST)
- **Commits**: `fix(matcher): countrywide India location matching and Delhi/NCR city aliases in strict location filter`
- **Files Modified**: `scripts/applier.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **🇮🇳 Countrywide India Search Matching**: Resolved an issue where searching with `targetLocation: "India"` or `"All India"` caused jobs in Bengaluru, Pune, Mumbai, Hyderabad, etc. to be skipped as "Outside Target Location". When target location is India or All India, all valid Indian locations are treated as valid matches.
  2. **🏙️ Delhi NCR Regional Aliases**: Added bidirectional alias resolution between `Delhi`, `NCR`, `Gurgaon`, `Gurugram`, and `Noida` so National Capital Region postings match regardless of whether the employer labeled the card with Gurgaon or Delhi NCR.

### `v1.1.2` — Math Balancing & Incomplete Application Auto-Save
- **Date**: September 11, 2026 (16:50 IST)
- **Commits**: `fix(accounting): auto-save incomplete Easy Apply applications to prevent lost opportunities and maintain mathematical balance`
- **Files Modified**: `scripts/applier.js`, `scripts/background.js`, `popup/popup.js`, `popup/popup.css`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **📋 Auto-Save Incomplete Applications**: When an Easy Apply wizard gets stalled (e.g. unhandled custom question or multi-step limit exceeded), the job is now automatically saved into `Saved Jobs` with the diagnostic reason (e.g. `⚠️ Incomplete: Unresolved Questions`). This guarantees that matched opportunities that passed all candidate criteria are never discarded.
  2. **⚖️ 100% Mathematical Accounting Balance**: With incomplete applications recorded in `Saved Jobs` (which triggers `saved: 1`), the fundamental accounting equation $\mathbf{\text{Scanned} = \text{Applied} + \text{Saved} + \text{Skipped}}$ holds with 100% mathematical consistency across all Daily, Weekly, Monthly, and Yearly analytics rollups.
  3. **🎨 Coral Incomplete Badge**: Incomplete jobs requiring quick manual submission are prominently highlighted in the Saved Jobs tab with a distinctive coral/red warning badge (`rgba(239, 68, 68, 0.15)`).
  4. **🛡️ Crawler Loop Exception Guard**: Added a try-catch fallback in the job card inspection loop so unexpected DOM exceptions dispatch `skipped: 1 (reason: 'unrecognized')` instead of causing dangling scanned metrics.

### `v1.1.1` — UI Spacing & Drop-off Reconciliation
- **Date**: September 11, 2026 (16:30 IST)
- **Commits**: `fix(ui): responsive drop-off and table heights, equalized 6-tab nav bar, and skip metric reconciliation`
- **Files Modified**: `popup/popup.html`, `popup/popup.css`, `popup/popup.js`, `manifest.json`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **📐 Responsive Card Heights**: Refactored `.logs-dropoff-card` to dynamic `height: auto; max-height: 185px;` and `.logs-details-card` to `min-height: 110px; max-height: 215px; height: auto;`, preventing empty dark block voids when displaying short lists while keeping long lists cleanly scrollable.
  2. **🧭 Equalized 6-Tab Navigation Spacing**: Balanced all 6 navigation buttons (`🚀 Auto-Apply`, `⚙️ Rules`, `✅ Applied`, `📋 Saved Jobs`, `📊 Logs`, `👤 Profile & QA`) across the 520px body with `10.5px` typography, `padding: 10px 2px`, and `justify-content: space-between`.
  3. **🔄 Skip Metric Reconciliation**: Updated `renderDropoffAnalytics(reasons, totalPeriodSkipped)` across Daily, Weekly, Monthly, and Yearly views. If `totalPeriodSkipped > categorizedTotal`, the remaining skips are automatically categorized as `⏳ Prior / General Filters` so the breakdown sum matches the period totals.

### `v1.1.0` — Major Productivity & Intelligence Suite
- **Date**: September 11, 2026 (16:00 IST)
- **Commits**: `feat(suite): logs analytics, drop-off breakdown, multi-role queue, company blacklist, audio chime, screening QA manager`
- **Files Modified**: `manifest.json`, `data/default_profile.json`, `popup/popup.html`, `popup/popup.css`, `popup/popup.js`, `scripts/applier.js`, `scripts/background.js`, `CHANGELOG.md`.
- **What Was Added / Updated:**
  1. **📊 Dedicated Logs & Historical Analytics Tab**: Added a 5th tab featuring Daily, Weekly, Monthly, and Yearly time-bucketed analytics for Scanned, Applied, Saved, and Skipped metrics, a Period Progress bar, CSV export, and clear history.
  2. **🎯 Filter Drop-off Analytics**: Detailed visual breakdown card showing exact counts and percentages for why listings were skipped (`Experience Cutoff`, `Salary Floor`, `Blacklist Keyword`, `Location Mismatch`, `Blocked Company`, `External Site`, `AI Spam`, `Title Relevance`, `Unrecognized`).
  3. **🧠 Screening Q&A Bank Manager**: Interactive UI under Profile & QA tab to view, add, edit, or delete custom question-and-answer pairs stored in `userProfile.screening`. Features keyword tags, edit/delete actions, and a collapsible form.
  4. **⚡ Easy Apply Only Mode**: Added `rule-easy-apply-only` toggle in Rules & Filters to skip external company-site jobs automatically without saving them.
  5. **🏢 Blocked Companies Blacklist**: Added `rule-blocked-companies` in Rules & Filters to filter out third-party staffing agencies and consultancies (e.g. `TeamLease, Quess Corp, Crossing Hurdles, Outlier`).
  6. **🔔 Synthesized Audio Chimes**: Web Audio API two-tone synthesizer (587Hz -> 880Hz) alerting users when CAPTCHA, manual question input, or session completion occurs.
  7. **🔄 Multi-Role Search Queue**: Supports comma-separated job titles in search queries (e.g. `Data Analyst, MIS Analyst, BI Analyst`), automatically progressing to the next role when search pages finish via `QUERY_RESULTS_FINISHED`.
  8. **📜 CHANGELOG.md Ledger**: Official chronological release history tracking updates and fixes.

### `v1.0.0` — Production Release
- **Date**: September 10, 2026 (20:50 IST)
- **Commits**: `feat(core): autonomous LinkedIn easy-apply, spam shield, title relevance, salary & exp parser, native save`
- **What Was Added:**
  - Autonomous LinkedIn Easy Apply form filler with synthetic React event dispatching.
  - 🛡️ AI Gig & Annotation Spam Shield filtering hourly dollar rates and crowdsourcing agencies.
  - 🎯 Strict Job Title Relevance Filter ensuring target role keywords are present.
  - 📍 Strict Location Matcher and Bangalore/Bengaluru alias resolution.
  - 💰 Salary Floor Evaluator and 🎓 Experience Cutoff Evaluator.
  - 💾 LinkedIn Native [Save] button automation to bookmark jobs on candidate LinkedIn profiles.
  - 🚫 Automatic unchecking of the "Follow company" box on application review step.
  - 🖥️ In-page floating status pill and real-time live activity log stream.
