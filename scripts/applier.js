/**
 * LinkedIn Auto-Applier - Core Crawl & Apply Engine
 * Scans LinkedIn job cards, evaluates experience badges and descriptions,
 * auto-applies to Easy Apply listings, saves company site jobs, and navigates pages.
 */

(function () {
  if (window !== window.top) {
    console.log('[LinkedIn Auto-Applier] Child frame detected; skipping top-level crawler.');
    return;
  }

  let isRunning = false;
  let isLaunching = false;
  let isHalted = false;
  let isPaused = false;
  let isStalledForUser = false;
  let processedJobIds = new Set();
  const appliedJobIdSet = new Set();

  async function loadAppliedJobIds() {
    try {
      const data = await chrome.storage.local.get(['appliedJobs']);
      const list = data?.appliedJobs || [];
      appliedJobIdSet.clear();
      list.forEach(j => {
        if (j.id) appliedJobIdSet.add(String(j.id));
        if (j.jobId) appliedJobIdSet.add(String(j.jobId));
      });
    } catch (_) {}
  }

  async function loadProcessedJobIds() {
    try {
      const data = await chrome.storage.local.get(['autoApplySession']);
      const list = data?.autoApplySession?.processedJobIds || [];
      processedJobIds.clear();
      list.forEach(id => processedJobIds.add(String(id)));
    } catch (_) {}
    await loadAppliedJobIds();
  }

  async function persistProcessedJobId(jobId) {
    if (!jobId) return;
    const cleanId = String(jobId);
    processedJobIds.add(cleanId);
    try {
      const data = await chrome.storage.local.get(['autoApplySession']);
      if (data?.autoApplySession) {
        if (!data.autoApplySession.processedJobIds) data.autoApplySession.processedJobIds = [];
        if (!data.autoApplySession.processedJobIds.includes(cleanId)) {
          data.autoApplySession.processedJobIds.push(cleanId);
          await chrome.storage.local.set({ autoApplySession: data.autoApplySession });
        }
      }
    } catch (_) {}
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function humanDelay(baseMs = 1000) {
    const jitter = Math.floor(Math.random() * 400) - 150;
    return sleep(Math.max(600, baseMs + jitter));
  }

  function isElementVisible(el) {
    if (!el) return false;
    try {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
      if (style.display === 'contents') {
        const child = el.querySelector('a, button, div, span') || el.firstElementChild;
        return child ? isElementVisible(child) : true;
      }
      if (el.offsetWidth > 0 || el.offsetHeight > 0) return true;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return true;
      const clientRects = el.getClientRects();
      if (clientRects && clientRects.length > 0 && clientRects[0].width > 0) return true;
    } catch (_) {}
    return false;
  }

  const CHROME_AND_FILTER_EXCLUDE_SELECTOR = [
    'header',
    'footer',
    'dialog',
    '[data-testid="dialog"]',
    '.global-nav',
    'nav.global-nav',
    'nav[aria-label*="Primary" i]',
    'nav[aria-label*="Pagination" i]',
    '#msg-overlay',
    '.msg-overlay-list-bubble',
    'aside',
    '[role="dialog"]',
    '[role="banner"]',
    '[role="contentinfo"]',
    '[role="toolbar"]',
    '.search-reusables__filters-bar-grouping',
    '#search-reusables__filters-bar',
    '[data-view-name*="filter" i]'
  ].join(', ');

  const DETAIL_PANE_SELECTORS = [
    '[data-sdui-screen*="SemanticJobDetails"]',
    '.scaffold-layout__detail',
    '.jobs-search-two-pane__details',
    '[data-view-name="job-details"]',
    '[data-view-name="job-detail"]',
    '[data-testid*="job-details" i]',
    '.jobs-search__job-details',
    '.jobs-search__job-details--wrapper',
    'div.job-view-layout',
    '.jobs-details__main-content',
    'section[class*="job-details"]'
  ];

  function isInsideFilterOrChrome(el) {
    if (!el) return false;
    try {
      if (el.closest(CHROME_AND_FILTER_EXCLUDE_SELECTOR)) return true;
      const aria = (el.getAttribute?.('aria-label') || '').toLowerCase();
      if (aria.includes('filter')) return true;
      if (el.hasAttribute?.('aria-pressed') && el.closest('ul, div')?.textContent?.toLowerCase().includes('past 24 hours')) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function containsLeftJobCards(el) {
    if (!el) return false;
    return Boolean(el.querySelector(
      '[componentkey="SearchResultsMainContent"], [componentkey^="job-card-component-ref-"], [data-view-name="job-card"], div[data-job-id], [data-occludable-job-id], li.jobs-search-results__list-item, a.job-card-list__title--link'
    ));
  }

  function getDetailsPane() {
    for (const sel of DETAIL_PANE_SELECTORS) {
      try {
        const candidates = Array.from(document.querySelectorAll(sel));
        for (const el of candidates) {
          if (isElementVisible(el) && !el.matches('main, body, html') && !containsLeftJobCards(el)) {
            if (sel.includes('SemanticJobDetails')) {
              const hasTopActions = Boolean(el.querySelector('a[href*="/jobs/view/"], button[aria-label*="Apply" i], a[aria-label*="Apply" i], button[aria-label*="Save" i]'));
              if (!hasTopActions) {
                const lazyWrapper = el.closest('div[data-testid="lazy-column"]:not([componentkey="SearchResultsMainContent"])');
                if (lazyWrapper && !containsLeftJobCards(lazyWrapper)) return lazyWrapper;
              }
            }
            return el;
          }
        }
      } catch (_) {}
    }

    // SDUI right lazy-column direct lookup (/jobs/search-results/ pairs left SearchResultsMainContent with right UUID lazy-column)
    try {
      const lazyCols = Array.from(document.querySelectorAll('div[data-testid="lazy-column"]'));
      for (const col of lazyCols) {
        if (col.getAttribute('componentkey') === 'SearchResultsMainContent') continue;
        if (!isElementVisible(col) || containsLeftJobCards(col)) continue;
        const r = col.getBoundingClientRect();
        const hasJobSignals = Boolean(col.querySelector(
          'a[href*="/jobs/view/"], button[aria-label*="Easy Apply" i], button[aria-label*="Apply" i], a[aria-label*="Apply" i], button[aria-label*="Save" i]'
        )) || (col.textContent || '').toLowerCase().includes('about the job');
        if (hasJobSignals && r.width >= 240) {
          return col;
        }
      }
    } catch (_) {}

    // Structural fallback for SDUI (/jobs/search-results/) when CSS classes are obfuscated
    try {
      const firstCardHint = document.querySelector(
        '[role="button"][componentkey^="job-card-component-ref-"], div[componentkey^="job-card-component-ref-"], [componentkey="SearchResultsMainContent"], [data-view-name="job-card"], div[data-job-id], [data-occludable-job-id], li.jobs-search-results__list-item, a.job-card-list__title--link'
      );
      const aboutAnchors = Array.from(document.querySelectorAll(
        '#job-details, .jobs-description__content, .jobs-box__html-content, h2, h3, a[href*="/jobs/view/"], [data-sdui-screen*="SemanticJobDetails"], [data-view-name="job-apply-button"], button[aria-label*="Easy Apply" i], button[aria-label*="Save" i]'
      )).filter(el => {
        if (el.id === 'job-details' || el.classList.contains('jobs-description__content') || el.matches('[data-sdui-screen*="SemanticJobDetails"]')) return true;
        if (el.matches('h2, h3')) {
          const txt = (el.textContent || '').trim().toLowerCase();
          return txt === 'about the job' || txt === 'about the company';
        }
        if (isInsideFilterOrChrome(el)) return false;
        if (el.closest('[role="button"][componentkey^="job-card-component-ref-"], [componentkey="SearchResultsMainContent"], [data-view-name="job-card"], li.jobs-search-results__list-item')) return false;
        const r = el.getBoundingClientRect();
        return window.innerWidth < 900 || r.left > window.innerWidth * 0.22;
      });

      for (const anchor of aboutAnchors) {
        if (isInsideFilterOrChrome(anchor)) continue;
        let bestPane = null;
        let p = anchor.parentElement;
        while (p && p !== document.body && p !== document.documentElement && !p.matches('main')) {
          if ((firstCardHint && p.contains(firstCardHint)) || containsLeftJobCards(p)) break;
          const pRect = p.getBoundingClientRect();
          if (window.innerWidth >= 900 && pRect.left <= window.innerWidth * 0.18) break;
          const hasActionArea = Boolean(p.querySelector('button, a[href*="apply" i], a[href*="/jobs/view/"], [aria-label*="Save" i], [aria-label*="Apply" i]'));
          if (hasActionArea && pRect.width >= 240) {
            bestPane = p;
          }
          p = p.parentElement;
        }
        if (bestPane) return bestPane;
      }
    } catch (_) {}

    return null;
  }

  function isInsideDetailsPaneOrNav(el, cachedDetailsPane = undefined) {
    if (!el) return false;
    try {
      if (isInsideFilterOrChrome(el)) return true;
      if (el.closest(
        '[data-sdui-screen*="SemanticJobDetails"], .scaffold-layout__detail, .jobs-search-two-pane__details, [data-view-name="job-details"], [data-view-name="job-detail"], #job-details, .jobs-description__content, .jobs-search__job-details, div.job-view-layout, .jobs-details__main-content, .job-details-jobs-unified-top-card'
      )) {
        return true;
      }
      const pane = cachedDetailsPane !== undefined ? cachedDetailsPane : getDetailsPane();
      if (pane && pane.contains(el)) return true;
    } catch (_) {
      return false;
    }
    return false;
  }

  // Synthesize pleasant two-tone chime via Web Audio API (offline, zero assets)
  function playAudioChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15); // A5
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch (_) {}
  }

  function syncFloatingPillState(pill, isDone = false) {
    if (!pill) return;
    const dot = pill.querySelector('#pill-dot');
    const pauseBtn = pill.querySelector('#pill-pause-btn');
    const stopBtn = pill.querySelector('#pill-stop-btn');

    if (isDone) {
      if (dot) { dot.style.background = '#0a66c2'; dot.style.boxShadow = 'none'; }
      if (pauseBtn) pauseBtn.style.display = 'none';
      if (stopBtn) {
        stopBtn.textContent = '✕ Close';
        stopBtn.style.background = '#475569';
        stopBtn.onclick = () => pill.remove();
      }
      return;
    }

    if (pauseBtn) {
      pauseBtn.style.display = 'inline-block';
      if (isPaused) {
        pauseBtn.textContent = '▶ Resume';
        pauseBtn.style.background = '#10b981';
        pauseBtn.style.color = '#ffffff';
      } else {
        pauseBtn.textContent = '⏸ Pause';
        pauseBtn.style.background = '#f59e0b';
        pauseBtn.style.color = '#0f172a';
      }
    }
    if (dot) {
      const color = isPaused ? '#f59e0b' : '#10b981';
      dot.style.background = color;
      dot.style.boxShadow = `0 0 8px ${color}`;
    }
  }

  function updateFloatingPill(text, isDone = false) {
    let pill = document.getElementById('linkedin-auto-applier-pill');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'linkedin-auto-applier-pill';
      pill.innerHTML = `
        <div style="position: fixed; bottom: 20px; right: 20px; z-index: 2147483647; background: #0f172a; color: #f8fafc; border: 1px solid #0a66c2; box-shadow: 0 10px 25px rgba(0,0,0,0.5); border-radius: 30px; padding: 8px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 10px; cursor: default;">
          <span id="pill-dot" style="width: 8px; height: 8px; border-radius: 50%; background: #10b981; box-shadow: 0 0 8px #10b981; display: inline-block;"></span>
          <span id="pill-text">${text}</span>
          <button id="pill-pause-btn" style="background: #f59e0b; color: #0f172a; border: none; border-radius: 12px; padding: 4px 10px; font-size: 11px; font-weight: 700; cursor: pointer;">⏸ Pause</button>
          <button id="pill-stop-btn" style="background: #ef4444; color: white; border: none; border-radius: 12px; padding: 4px 10px; font-size: 11px; font-weight: 700; cursor: pointer;">⏹ Stop</button>
        </div>
      `;
      document.body.appendChild(pill);
      pill.querySelector('#pill-pause-btn').addEventListener('click', () => {
        const nextPaused = !isPaused;
        isPaused = nextPaused;
        syncFloatingPillState(pill, false);
        const pillTextEl = pill.querySelector('#pill-text');
        if (pillTextEl) {
          pillTextEl.textContent = nextPaused ? '⏸ Paused — Click Resume' : '▶️ Resuming Auto-Apply...';
        }
        chrome.runtime.sendMessage({ action: nextPaused ? 'PAUSE_AUTO_APPLY' : 'RESUME_AUTO_APPLY' }).catch(() => {});
      });
      pill.querySelector('#pill-stop-btn').addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'STOP_AUTO_APPLY' }).catch(() => {});
        pill.remove();
      });
    }

    const pillText = pill.querySelector('#pill-text');
    if (pillText) pillText.textContent = (isPaused && !isDone) ? '⏸ Paused — Click Resume' : text;
    syncFloatingPillState(pill, isDone);
  }

  async function waitIfPaused(resumeMessage = '') {
    if (!isPaused || isHalted) return false;
    updateFloatingPill('⏸ Paused — Click Resume');
    while (isPaused && !isHalted) {
      await sleep(400);
      try {
        const res = await chrome.storage.local.get(['autoApplySession']);
        if (res?.autoApplySession) {
          if (!res.autoApplySession.isRunning) {
            isHalted = true;
            isPaused = false;
            break;
          }
          isPaused = Boolean(res.autoApplySession.isPaused);
        }
      } catch (_) {}
    }
    if (!isHalted && isRunning && resumeMessage) {
      updateFloatingPill(resumeMessage);
    }
    return true;
  }

  function removeFloatingPill() {
    const pill = document.getElementById('linkedin-auto-applier-pill');
    if (pill) pill.remove();
  }

  function log(message, type = 'info') {
    console.log(`[LinkedIn Auto-Applier] ${message}`);
    chrome.runtime.sendMessage({ action: 'APPEND_LOG', message, logType: type }).catch(() => {});
    if (isRunning && !isPaused) updateFloatingPill(message.slice(0, 48));
  }

  function triggerClick(el) {
    if (!el) return;
    try {
      if (typeof el.focus === 'function') el.focus();
      const mouseEventInit = { bubbles: true, cancelable: true, view: window };
      el.dispatchEvent(new MouseEvent('mousedown', mouseEventInit));
      el.dispatchEvent(new MouseEvent('mouseup', mouseEventInit));
      if (typeof el.click === 'function') {
        el.click();
      } else {
        el.dispatchEvent(new MouseEvent('click', mouseEventInit));
      }
    } catch (_) {
      try { el.click(); } catch (e) {}
    }
  }

  function buildLinkedInSearchUrl(queryStr, settings = {}) {
    const query = queryStr || 'Data Analyst';
    const location = settings.targetLocation || '';
    const dateFilter = settings.dateFilter || 'r86400';
    const sortBy = settings.sortBy || 'DD';

    let url = `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(query)}`;
    if (location && location.trim() !== '' && location.toLowerCase() !== 'any') {
      url += `&location=${encodeURIComponent(location)}`;
    }
    if (dateFilter && dateFilter !== 'any') {
      url += `&f_TPR=${encodeURIComponent(dateFilter)}`;
    }
    if (sortBy) {
      url += `&sortBy=${encodeURIComponent(sortBy)}`;
    }
    if (settings.easyApplyOnly || settings.dualStrategy === false) {
      url += `&f_AL=true`;
    }
    return url;
  }

  function parseExperienceRequirement(title = '', description = '', badges = '') {
    const titleAndBadges = `${title}\n${badges}`.toLowerCase().replace(/[\u2010-\u2015\u2212\u2013\u2014]/g, '-');
    const fullText = `${titleAndBadges}\n${description.toLowerCase().replace(/[\u2010-\u2015\u2212\u2013\u2014]/g, '-')}`;

    // 1. Explicit Freshers / Entry-level indicators in title/badges or explicit phrasing
    if (/\b(fresher|entry level|intern|trainee)\b/i.test(titleAndBadges) ||
        /\b(0\s*-\s*[1-5]\s*(?:years?|yrs?)|0\s*to\s*[1-5]\s*(?:years?|yrs?)|no experience required|freshers(?:\s+are)?\s+welcome|0\+?\s*years?\s+(?:of\s+)?experience)\b/i.test(fullText)) {
      return 0;
    }

    // 2. Explicit patterns for required experience
    const expPatterns = [
      /(?:experience|exp)\s*(?:required|needed|mandatory)?\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(?:to|-|\+)?\s*(\d+(?:\.\d+)?)?\s*(?:years?|yrs?)/i,
      /(\d+(?:\.\d+)?)\s*(?:to|-)\s*(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:[a-z0-9\-/]+\s+){0,4}(?:experience|exp)\b/i,
      /(\d+(?:\.\d+)?)\s*\+\s*(?:years?|yrs?)\s+(?:of\s+)?(?:[a-z0-9\-/]+\s+){0,4}(?:experience|exp)\b/i,
      /(\d+(?:\.\d+)?)\s*(?:years?|yrs?)\s+(?:of\s+)?(?:[a-z0-9\-/]+\s+){0,4}(?:experience|exp)\b/i,
      /(?:minimum|at\s+least)\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)(?:\s+(?:of\s+)?(?:[a-z0-9\-/]+\s+){0,4}(?:experience|exp))?/i
    ];

    for (const pat of expPatterns) {
      const match = fullText.match(pat);
      if (match && match[1]) {
        const val = parseFloat(match[1]);
        if (!isNaN(val) && val >= 0 && val <= 30) {
          return val;
        }
      }
    }

    // 3. Senior role title hints
    if (/\b(senior|sr\.|lead|manager|principal|architect|director|head of|vp|vice president)\b/i.test(title)) {
      if (!/\b(executive|assistant|junior|jr\.|trainee|associate)\b/i.test(title)) {
        return 4;
      }
    }

    return null;
  }

  function parseMonthlySalary(salaryStr) {
    if (!salaryStr) return null;
    const lower = salaryStr.toLowerCase().replace(/,/g, '');
    const matchTokens = lower.match(/\d+(?:\.\d+)?\s*(?:k|l|lpa|lac|lakh|lakhs)?/g);
    if (!matchTokens || matchTokens.length === 0) return null;

    const hasLakhUnit = /\b(?:lpa|lac|lakh|lakhs)\b|\d+(?:\.\d+)?\s*l\b/i.test(lower);
    const hasKUnit = !hasLakhUnit && /\d+(?:\.\d+)?\s*k\b/i.test(lower);
    const hasAnnualUnit = hasLakhUnit || /\b(?:year|yr|yrs|annum)\b|\/y(?:ea)?r/i.test(lower);
    const hasMonthlyUnit = /\b(?:month|mo|pm|per month)\b|\/m(?:onth|o)\b/i.test(lower);

    const parsedMonthly = [];
    for (const rawTok of matchTokens) {
      const m = rawTok.match(/^(\d+(?:\.\d+)?)\s*(k|l|lpa|lac|lakh|lakhs)?$/i);
      if (!m) continue;
      let val = parseFloat(m[1]);
      if (isNaN(val) || val <= 0) continue;
      const suffix = (m[2] || '').toLowerCase();

      if (suffix === 'l' || suffix === 'lpa' || suffix === 'lac' || suffix === 'lakh' || suffix === 'lakhs' || (!suffix && hasLakhUnit && val < 100)) {
        val = val * 100000;
        parsedMonthly.push(Math.round(val / 12));
        continue;
      }
      if (suffix === 'k' || (!suffix && hasKUnit && val < 500)) {
        val = val * 1000;
      }

      if (val < 1000 && !suffix && !hasLakhUnit && !hasKUnit) continue;
      if (hasAnnualUnit || (!hasMonthlyUnit && val > 100000)) {
        parsedMonthly.push(Math.round(val / 12));
      } else if (hasMonthlyUnit || (val >= 3000 && val <= 100000)) {
        parsedMonthly.push(Math.round(val));
      }
    }

    if (parsedMonthly.length === 0) return null;
    return {
      minMonthly: Math.min(...parsedMonthly),
      maxMonthly: Math.max(...parsedMonthly)
    };
  }

  function extractSalaryTextFromScope(scope, descText = '') {
    if (scope) {
      const explicitEl = (() => {
        try {
          return scope.querySelector('.job-details-jobs-unified-top-card__job-insight:has([data-test-icon*="money"]), [data-test-icon*="money"]');
        } catch (_) {
          return null;
        }
      })();
      if (explicitEl && explicitEl.textContent.trim()) {
        return explicitEl.textContent.trim();
      }

      // Check top-card pills / spans in SDUI before "About the job"
      const topCandidates = Array.from(scope.querySelectorAll('span, div, li, p'))
        .filter(el => el.children.length <= 2 && !el.closest('#job-details, .jobs-description__content'));
      for (const el of topCandidates.slice(0, 60)) {
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt.length > 3 && txt.length < 80 && /(?:₹|inr|\$|lpa|\/mo|\/yr|per month|per annum|\d+k\b|\d+(?:\.\d+)?l\b)/i.test(txt)) {
          return txt;
        }
      }
    }

    if (descText) {
      const m = descText.match(/(?:salary|ctc|compensation|stipend|pay\s*range)\s*[:\-]?\s*([^\n]{3,90})/i);
      if (m && m[1]) {
        return m[1].trim();
      }
    }
    return '';
  }

  function isValidDetailsActionEl(el, detailsPane) {
    if (!el || !isElementVisible(el)) return false;
    if (isInsideFilterOrChrome(el)) return false;
    if (el.closest('[data-view-name="job-card"], li.jobs-search-results__list-item, div.job-card-container')) return false;
    if (detailsPane && !detailsPane.contains(el)) return false;
    const aria = (el.getAttribute('aria-label') || '').toLowerCase();
    if (aria.includes('filter')) return false;
    return true;
  }

  function inspectApplyButton(detailsPane, card = null) {
    const scope = (detailsPane && detailsPane !== document && !detailsPane.matches?.('main, body, html'))
      ? detailsPane
      : getDetailsPane();

    if (!scope) {
      return { type: 'unknown', element: null };
    }

    // 0. Check if already applied status is shown in details pane top card
    const appliedStatusEl = scope.querySelector('.jobs-s-apply--fadein, [data-test-job-card-applied]');
    if (appliedStatusEl && /\bapplied\b/i.test(appliedStatusEl.textContent || '')) {
      return { type: 'already_applied', element: appliedStatusEl };
    }

    // 1. Direct Easy Apply button/link selectors strictly scoped inside details pane
    const easyApplySelectors = [
      'button.jobs-apply-button',
      'button.jobs-apply-button--top-card',
      '.jobs-apply-button--top-card button',
      '.jobs-apply-button--top-card a',
      '[data-view-name="job-apply-button"]',
      'button[data-job-id][aria-label*="Easy Apply" i]',
      'button[aria-label*="Easy Apply" i]',
      'a[aria-label*="Easy Apply" i]',
      'button[data-control-name="jobdetails_topcard_inapply"]',
      '.jobs-s-apply button',
      '.jobs-s-apply a',
      'button:has(span.jobs-apply-button__text)'
    ];

    for (const sel of easyApplySelectors) {
      try {
        const candidates = Array.from(scope.querySelectorAll(sel));
        for (const btn of candidates) {
          if (!isValidDetailsActionEl(btn, scope)) continue;
          const txt = `${btn.textContent || ''} ${btn.getAttribute('aria-label') || ''}`.replace(/\s+/g, ' ').trim().toLowerCase();
          if (txt.includes('easy apply') && !txt.includes('applied')) {
            return { type: 'easy_apply', element: btn };
          }
        }
      } catch (_) {}
    }

    // 2. Check all visible buttons & links inside detailsPane ONLY (never <main>!)
    const allControls = Array.from(scope.querySelectorAll('button, a, div[role="button"]'))
      .filter(el => isValidDetailsActionEl(el, scope));

    const textEasyApply = allControls.find(b => {
      const t = `${b.textContent || ''} ${b.getAttribute('aria-label') || ''}`.replace(/\s+/g, ' ').toLowerCase().trim();
      return t.includes('easy apply') && !t.includes('filter') && !t.includes('applied');
    });
    if (textEasyApply) {
      return { type: 'easy_apply', element: textEasyApply };
    }

    // 3. Check for External Apply button / link inside detailsPane top section
    const extApply = allControls.find(b => {
      // Ignore bottom "Similar jobs" / description body links unless explicitly top-card apply CTA
      if (b.closest('#job-details, .jobs-description__content, .jobs-box__html-content')) return false;
      const t = `${b.textContent || ''} ${b.getAttribute('aria-label') || ''}`.replace(/\s+/g, ' ').toLowerCase().trim();
      return (t === 'apply' ||
              /^apply(?:\s+now)?(?:\s*↗)?$/i.test(t) ||
              t.startsWith('apply on ') ||
              t.startsWith('apply to ') ||
              t.includes('apply on company website') ||
              b.classList.contains('jobs-apply-button')) &&
             !t.includes('easy apply') &&
             !t.includes('filter') &&
             !t.includes('applied');
    });
    if (extApply) {
      let resolvedUrl = window.location.href;
      const rawHref = extApply.getAttribute('href');
      const hasExternalUrl = Boolean(rawHref && rawHref !== '#');
      if (hasExternalUrl) {
        resolvedUrl = extApply.href || rawHref;
        try {
          const parsed = new URL(resolvedUrl, window.location.origin);
          if (parsed.pathname.includes('/safety/go') && parsed.searchParams.get('url')) {
            resolvedUrl = parsed.searchParams.get('url');
          }
        } catch (_) {}
      } else if (card) {
        const jid = extractCardJobId(card);
        if (jid && /^\d{6,14}$/.test(String(jid))) {
          resolvedUrl = `https://www.linkedin.com/jobs/view/${jid}/`;
        }
      }
      return { type: 'company_site', element: extApply, url: resolvedUrl, hasExternalUrl, rawHref: rawHref || '' };
    }

    // 4. Already applied fallback text check inside top card
    const appliedNotice = allControls.find(b => {
      const t = (b.textContent || '').replace(/\s+/g, ' ').toLowerCase().trim();
      return t === 'applied' || /^applied\s+(?:\d|on\s|today|yesterday|just)/i.test(t);
    });
    if (appliedNotice) {
      return { type: 'already_applied', element: appliedNotice };
    }

    return { type: 'unknown', element: null };
  }

  // Trigger LinkedIn's native Save button in the job details top card
  function triggerLinkedInNativeSave(scope) {
    const container = (scope && scope !== document && !scope.matches?.('main, body, html'))
      ? scope
      : getDetailsPane();
    if (!container) {
      console.log('[LinkedIn Auto-Applier] Details pane not found for Native Save.');
      return false;
    }

    const selectors = [
      'button.jobs-save-button',
      'button[data-job-id][aria-label*="Save" i]',
      'button[aria-label*="Save the job" i]',
      'button[aria-label*="Save job" i]',
      'button[aria-label*="Save this job" i]',
      'button[data-control-name="save_job"]',
      '.jobs-apply-button--top-card ~ button',
      'button[aria-label="Save" i]'
    ];

    let saveBtn = null;
    for (const sel of selectors) {
      try {
        const el = container.querySelector(sel);
        if (el && isValidDetailsActionEl(el, container)) {
          saveBtn = el;
          break;
        }
      } catch (_) {}
    }

    if (!saveBtn) {
      const allButtons = Array.from(container.querySelectorAll('button')).filter(b => isValidDetailsActionEl(b, container));
      saveBtn = allButtons.find(b => {
        const txt = (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        const isSave = (txt === 'save' || aria === 'save' || aria === 'save job' || aria.startsWith('save '));
        const isNotSaved = !txt.includes('saved') && !aria.includes('saved') && !aria.includes('remove') && !aria.includes('unsave');
        return isSave && isNotSaved;
      });
    }

    if (saveBtn) {
      const txt = (saveBtn.innerText || saveBtn.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const aria = (saveBtn.getAttribute('aria-label') || '').toLowerCase();
      const isAlreadySaved = txt.includes('saved') || aria.includes('saved') || aria.includes('remove') || aria.includes('unsave') || saveBtn.classList.contains('jobs-save-button--saved');

      if (!isAlreadySaved) {
        log('💾 Clicking LinkedIn native [Save] button to bookmark on your LinkedIn profile...', 'info');
        triggerClick(saveBtn);
        return true;
      } else {
        log('ℹ️ Job is already bookmarked on your LinkedIn profile.', 'info');
        return true;
      }
    } else {
      console.log('[LinkedIn Auto-Applier] Native Save button not found in details pane.');
      return false;
    }
  }

  function cleanTitleText(raw = '') {
    if (!raw) return '';
    const cleanedLines = String(raw)
      .split(/\r?\n/)
      .map(l => l.replace(/\s*with verification\s*/gi, '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (cleanedLines.length === 0) return '';
    return cleanedLines[0];
  }

  function extractCardLines(card) {
    if (!card) return [];
    const ignoreRe = /^(?:promoted|viewed|saved|easy apply|(?:saved|viewed)(?:\s*[·•|]\s*(?:easy apply|be an early applicant))*|be an early applicant(?:\s*[·•|]\s*easy apply)?|\d+\s+(?:school\s+)?alumni\s+work\s+here|\d+\s+connections?\s+work\s+here|\d+\s+(?:minute|hour|day|week|month|second)s?\s+ago|actively\s+reviewing(?:\s+applicants)?|within\s+\d+|dismiss)$/i;
    return (card.innerText || card.textContent || '')
      .split(/\r?\n/)
      .map(s => s.replace(/\s*with verification\s*/gi, '').replace(/\s+/g, ' ').trim())
      .filter(s => s.length > 1 && !ignoreRe.test(s) && !/^\d+\s*(?:min|hr|day|wk|mo|minute|hour|day|week|month)s?\s+ago(?:\s*[·•|]\s*(?:be an early applicant|easy apply))?$/i.test(s));
  }

  function isGenericHeading(text = '') {
    const lower = text.trim().toLowerCase();
    return !lower ||
      lower === 'about the company' ||
      lower === 'about the job' ||
      lower === 'people also viewed' ||
      lower === 'similar jobs' ||
      lower === 'set alert for similar jobs' ||
      lower.startsWith('your profile and resume') ||
      lower.startsWith('get personalized tips') ||
      lower.startsWith('show match details') ||
      lower.startsWith('see jobs where') ||
      lower.startsWith('how promoted jobs');
  }

  function extractPaneHeadingText(pane) {
    if (!pane) return '';
    const headingEls = Array.from(pane.querySelectorAll(
      '.job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, h1[class*="job-title"], [data-view-name="job-details"] h1, a[href*="/jobs/view/"], h1, h2'
    ));
    for (const h of headingEls) {
      if (h.closest('#job-details, .jobs-description__content')) continue;
      if (h.tagName === 'A' && (h.getAttribute('href') || '').trim() === '#') continue;
      const t = cleanTitleText(h.textContent);
      if (t && !isGenericHeading(t)) return t;
    }
    return '';
  }

  // Extract clean Title, Company, and Location from both details pane and card
  function extractJobMetadata(scope, card) {
    const pane = (scope && scope !== document && !scope.matches?.('main, body, html')) ? scope : getDetailsPane();
    const cardLines = extractCardLines(card);

    // 1. Job Title: Extract from card first (most reliable source for active card)
    let jobTitle = '';
    if (card) {
      const cardTitleEl = card.querySelector(
        'a.job-card-list__title--link span[aria-hidden="true"], a.job-card-list__title--link strong, a.job-card-list__title--link, a.job-card-container__link, .job-card-list__title, [class*="job-card-list__title"], [class*="job-title"], p span[aria-hidden="true"], p, strong, h3, h2, a[href*="/jobs/view/"], a[href*="currentJobId="]'
      );
      if (cardTitleEl && !cardTitleEl.closest('button[aria-label*="Dismiss" i]')) {
        jobTitle = cleanTitleText(cardTitleEl.textContent);
      }
      if (!jobTitle) {
        const dismissBtn = card.querySelector('button[aria-label^="Dismiss " i]');
        const dismissAria = dismissBtn?.getAttribute('aria-label') || '';
        const dm = dismissAria.match(/^dismiss\s+(.+?)\s+job$/i);
        if (dm && dm[1]) jobTitle = dm[1].trim();
      }
      if (!jobTitle && cardLines.length > 0) {
        jobTitle = cardLines[0];
      }
    }

    // Supplement from details pane top card (avoid generic headings like "About the company")
    if ((!jobTitle || jobTitle === 'Unknown Role') && pane) {
      jobTitle = extractPaneHeadingText(pane);
    }
    if (!jobTitle) jobTitle = 'Unknown Role';

    // 2. Company
    let company = '';
    if (card) {
      const cardComp = card.querySelector(
        '.job-card-container__primary-description, .job-card-container__company-name, [class*="company-name"], [class*="primary-description"], .artdeco-entity-lockup__subtitle'
      );
      if (cardComp && cardComp.textContent.trim()) {
        company = cleanTitleText(cardComp.textContent);
      }
      if (!company && cardLines.length >= 2) {
        const candidateComp = cardLines.find(l => l !== jobTitle && !/\((?:remote|hybrid|on-site)\)/i.test(l));
        if (candidateComp) company = candidateComp;
      }
    }
    if (!company && pane) {
      const paneComp = pane.querySelector(
        '.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, a[href*="/company/"]'
      );
      if (paneComp && paneComp.textContent.trim() && !paneComp.closest('#job-details, .jobs-description__content')) {
        company = cleanTitleText(paneComp.textContent);
      }
    }
    if (!company) company = 'Unknown Company';

    // 3. Location
    let location = '';
    if (card) {
      const cardLoc = card.querySelector(
        '.job-card-container__metadata-item, .job-card-list__location, [class*="metadata-item"], [class*="job-card-container__metadata"], .artdeco-entity-lockup__caption'
      );
      if (cardLoc && cardLoc.textContent.trim()) {
        location = cleanTitleText(cardLoc.textContent);
      }
      if (!location && cardLines.length >= 3) {
        const candidateLoc = cardLines.find(l => l !== jobTitle && l !== company && !/alumni|connection|applicant|early|promoted/i.test(l));
        if (candidateLoc) location = candidateLoc;
      }
    }
    if ((!location || location === 'Unknown Location') && pane) {
      const primaryDescEl = pane.querySelector(
        '.job-details-jobs-unified-top-card__primary-description, .jobs-unified-top-card__primary-description, .job-details-jobs-unified-top-card__subtitle, .job-details-jobs-unified-top-card__tertiary-description-container'
      );
      if (primaryDescEl) {
        const rawDesc = primaryDescEl.textContent || '';
        const parts = rawDesc.split(/[·•|]/).map(s => s.trim()).filter(Boolean);
        const candidateLoc = parts.find(p => !p.toLowerCase().includes('ago') && !p.toLowerCase().includes('applicant') && !p.toLowerCase().includes('promoted') && p !== company);
        if (candidateLoc) location = candidateLoc;
      }
      if (!location) {
        const metaParagraphs = Array.from(pane.querySelectorAll('p')).slice(0, 12);
        for (const pEl of metaParagraphs) {
          const rawTxt = (pEl.textContent || '').replace(/\s+/g, ' ').trim();
          if (rawTxt.length > 3 && rawTxt.length < 180 && (/\bago\b/i.test(rawTxt) || rawTxt.includes('·'))) {
            const parts = rawTxt.split(/[·•|]/).map(s => s.trim()).filter(Boolean);
            const locPart = parts.find(pt =>
              pt !== company &&
              pt !== jobTitle &&
              !/\bago\b|\bapplicant|\bpromoted|\bresponses?\b|\bclicked\b|\breviewing\b/i.test(pt)
            );
            if (locPart) {
              location = locPart;
              break;
            }
          }
        }
      }
    }
    if (!location && pane) {
      const locSpan = pane.querySelector('.job-details-jobs-unified-top-card__bullet ~ span, [class*="workplace-type"]');
      if (locSpan && locSpan.textContent.trim()) location = cleanTitleText(locSpan.textContent);
    }
    if (!location) location = 'Unknown Location';

    return { jobTitle, company, location };
  }

  function extractCardTitleHint(card) {
    if (!card) return '';
    const el = card.querySelector(
      'a.job-card-list__title--link span[aria-hidden="true"], a.job-card-list__title--link strong, a.job-card-list__title--link, a.job-card-container__link, .job-card-list__title, [class*="job-title"], p span[aria-hidden="true"], p, strong, h3, a[href*="/jobs/view/"], a[href*="currentJobId="]'
    );
    if (el && !el.closest('button[aria-label*="Dismiss" i]')) {
      const t = cleanTitleText(el.textContent);
      if (t) return t;
    }
    const dismissBtn = card.querySelector('button[aria-label^="Dismiss " i]');
    const dismissAria = dismissBtn?.getAttribute('aria-label') || '';
    const dm = dismissAria.match(/^dismiss\s+(.+?)\s+job$/i);
    if (dm && dm[1]) return dm[1].trim();
    const lines = extractCardLines(card);
    return lines[0] || '';
  }

  function findDescriptionContainer(pane) {
    const scope = pane || document;
    const explicitDesc = scope.querySelector('#job-details, .jobs-description__content, .jobs-box__html-content, [data-view-name*="description"]');
    if (explicitDesc && (explicitDesc.innerText || explicitDesc.textContent || '').trim().length > 40) {
      return explicitDesc;
    }
    if (pane) {
      const aboutH = Array.from(pane.querySelectorAll('h2, h3, h4, p, span')).find(h => (h.textContent || '').trim().toLowerCase() === 'about the job');
      if (aboutH) {
        let p = aboutH.parentElement;
        while (p && p !== pane && !p.matches('main, body, [data-sdui-screen]')) {
          const txtLen = (p.innerText || p.textContent || '').trim().length;
          if (txtLen > 120) return p;
          p = p.parentElement;
        }
        if (aboutH.parentElement) return aboutH.parentElement;
      }
      const art = pane.querySelector('article');
      if (art) return art;
    }
    return explicitDesc || null;
  }

  async function expandJobDescription(pane) {
    if (!pane) return;
    const descScope = findDescriptionContainer(pane);
    const findExpanders = (root) => Array.from(root.querySelectorAll('button, a, span[role="button"], div[role="button"], span[tabindex], [data-testid="expandable-text-button"]')).filter(el => {
      if (!isElementVisible(el)) return false;
      if (el.closest('[data-view-name="job-card"], [componentkey^="job-card-component-ref-"]')) return false;
      const txt = (el.innerText || el.textContent || '').replace(/\u2026/g, '...').replace(/\s+/g, ' ').trim().toLowerCase();
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      if (txt.includes('match details') || txt.includes('promoted') || txt.includes('ai search') || aria.includes('about the company') || txt.includes('about the company')) return false;
      return el.getAttribute('data-testid') === 'expandable-text-button' ||
             txt === '... more' ||
             txt === '...more' ||
             txt === '.. more' ||
             txt === 'more' ||
             txt === 'see more' ||
             txt === 'read more' ||
             (txt === 'show more' && !el.closest('[aria-label*="company" i]')) ||
             aria.includes('click to see more description') ||
             aria.includes('show more, visually') ||
             aria.includes('see more');
    });

    let expandBtns = descScope ? findExpanders(descScope) : [];
    if (expandBtns.length === 0) {
      expandBtns = findExpanders(pane);
    }

    for (const btn of expandBtns) {
      try {
        btn.scrollIntoView({ behavior: 'instant', block: 'nearest' });
      } catch (_) {}
      triggerClick(btn);
    }
    if (expandBtns.length > 0) {
      await sleep(350);
    }
  }

  async function waitForJobDetails(card, jobId = null, prevUrlJobId = null, prevPaneTitle = '', expectedTitle = '', maxWaitMs = 4500) {
    const start = Date.now();
    await sleep(300);

    const normTitle = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const normExpected = normTitle(expectedTitle);
    const normPrev = normTitle(prevPaneTitle);
    const isNumericId = /^\d{6,14}$/.test(String(jobId || ''));
    const alreadyOnSameUrl = isNumericId && prevUrlJobId === String(jobId);

    while (Date.now() - start < maxWaitMs) {
      const pane = getDetailsPane();
      if (pane) {
        const currUrlJobId = new URLSearchParams(window.location.search).get('currentJobId');
        const currPaneTitle = extractPaneHeadingText(pane);
        const normCurr = normTitle(currPaneTitle);

        const paneHref = pane.querySelector('a[href*="/jobs/view/"]')?.getAttribute('href') || '';
        const paneIdMatch = paneHref.match(/\/jobs\/view\/(\d{6,14})/);
        const currPaneJobId = paneIdMatch ? paneIdMatch[1] : null;

        const paneDirectMatch = isNumericId && currPaneJobId === String(jobId);
        const paneShowsDifferentJob = isNumericId && currPaneJobId && currPaneJobId !== String(jobId);
        const urlSwitched = isNumericId && currUrlJobId === String(jobId) && !alreadyOnSameUrl;
        const titleChanged = !paneShowsDifferentJob && Boolean(normCurr && normPrev && normCurr !== normPrev);
        const titleMatchedExpected = !paneShowsDifferentJob && Boolean(
          normCurr && normExpected && normExpected !== normPrev && (normCurr.includes(normExpected) || normExpected.includes(normCurr))
        );
        const noPreviousContext = !paneShowsDifferentJob && !normPrev && !prevUrlJobId;

        const switchedReady = (alreadyOnSameUrl && !paneShowsDifferentJob) || paneDirectMatch || urlSwitched || titleChanged || titleMatchedExpected || noPreviousContext;

        const desc = findDescriptionContainer(pane);
        const hasActionBtn = Boolean(
          pane.querySelector('button.jobs-apply-button, [data-view-name="job-apply-button"], button[aria-label*="Apply" i], a[aria-label*="Apply" i], a[href*="/safety/go/"], button[aria-label*="Save" i]')
        );

        if (switchedReady && (desc || hasActionBtn)) {
          if (!hasActionBtn && Date.now() - start < 2000) {
            await sleep(250);
          }
          // Expand "... more" / "See more" before reading the description!
          await expandJobDescription(pane);
          return { detailsPane: pane, desc: findDescriptionContainer(pane), switched: true };
        }
      }
      await sleep(200);
    }

    const finalPane = getDetailsPane();
    if (finalPane) {
      await expandJobDescription(finalPane);
    }
    return {
      detailsPane: finalPane,
      desc: finalPane ? findDescriptionContainer(finalPane) : null,
      switched: false
    };
  }

  async function waitAndCloseEasyApplyModals(maxWaitMs = 7000, waitForConfirmation = false) {
    const start = Date.now();
    let sawSubmittedPopup = false;
    let sawErrorToast = null;
    let closeAttempts = 0;

    while (Date.now() - start < maxWaitMs) {
      const ff = window.LinkedInAutoFormFiller;
      if (!ff) return { closed: true, errorToast: sawErrorToast, notSubmitted: false };

      if (waitForConfirmation && !sawErrorToast) {
        const errTxt = ff.getSubmissionErrorToast?.();
        if (errTxt) {
          sawErrorToast = errTxt;
          log(`⚠️ LinkedIn reported a submission error toast: "${errTxt}"`, 'warning');
          ff.closeModal?.(document, { preferDone: false });
          await sleep(550);
          return { closed: !(ff.hasOpenModal?.()), errorToast: sawErrorToast, notSubmitted: true };
        }
      }

      const modal = ff.getModal?.();
      const submitted = ff.isApplicationSubmitted?.(modal);
      if (submitted) sawSubmittedPopup = true;

      if (modal) {
        // Right after clicking Submit, give LinkedIn up to 3.5s for the POST to resolve
        // into "Application sent" (or auto-close/error) before dismissing a non-submitted dialog
        if (waitForConfirmation && !submitted) {
          const elapsed = Date.now() - start;
          const validationErrors = elapsed >= 900 ? (ff.getValidationErrors?.(modal) || []) : [];
          if (validationErrors.length === 0 && elapsed < 3500) {
            await sleep(300);
            continue;
          }
          // Still stuck on non-submitted Easy Apply dialog -> close/discard and do NOT mark Applied
          closeAttempts++;
          ff.closeModal?.(document, { preferDone: false });
          await sleep(550);
          if (!ff.hasOpenModal?.()) {
            return { closed: true, errorToast: sawErrorToast, notSubmitted: true };
          }
          continue;
        }

        closeAttempts++;
        const clicked = ff.closeModal?.(document, { preferDone: closeAttempts >= 4 });
        if (clicked) {
          log(submitted
            ? 'Closed "Application sent" popup via top-right cross button.'
            : 'Dismissing open Easy Apply modal...', 'info');
        }
        await sleep(550);
        if (!ff.hasOpenModal?.() && (!waitForConfirmation || sawSubmittedPopup || Date.now() - start >= 2400)) {
          await sleep(450);
          if (!ff.hasOpenModal?.()) {
            const finalErr = waitForConfirmation && !sawErrorToast ? ff.getSubmissionErrorToast?.() : sawErrorToast;
            return { closed: true, errorToast: finalErr || null, notSubmitted: Boolean(finalErr) };
          }
        }
        continue;
      }

      // Wait briefly after Submit in case "Application sent" animation or error toast is still mounting
      if (waitForConfirmation && !sawSubmittedPopup && (Date.now() - start) < 2200) {
        await sleep(350);
        continue;
      }

      const finalErr = waitForConfirmation && !sawErrorToast ? ff.getSubmissionErrorToast?.() : sawErrorToast;
      return { closed: true, errorToast: finalErr || null, notSubmitted: Boolean(finalErr) };
    }

    const stillOpen = Boolean(window.LinkedInAutoFormFiller?.hasOpenModal?.());
    return { closed: !stillOpen, errorToast: sawErrorToast, notSubmitted: Boolean(waitForConfirmation && !sawSubmittedPopup) };
  }

  async function executeEasyApplyFlow(profile, settings, applyBtn = null) {
    log('Waiting for Easy Apply modal to load...', 'info');

    let modal = null;
    for (let wait = 0; wait < 7; wait++) {
      await sleep(550);
      modal = window.LinkedInAutoFormFiller?.getModal();
      if (modal) break;
    }

    // If modal didn't open, retry clicking the Easy Apply button once
    if (!modal && applyBtn && isElementVisible(applyBtn)) {
      log('Modal did not appear; re-triggering Easy Apply click...', 'info');
      triggerClick(applyBtn);
      for (let wait = 0; wait < 5; wait++) {
        await sleep(550);
        modal = window.LinkedInAutoFormFiller?.getModal();
        if (modal) break;
      }
    }

    if (!modal) {
      log('⚠️ Easy Apply modal did not open. Moving to next job.', 'warning');
      return { success: false, reason: 'modal_did_not_open' };
    }

    const maxSteps = 15;
    let stepCount = 0;
    let consecutiveUnchanged = 0;

    while (stepCount < maxSteps) {
      await waitIfPaused(`Easy Apply Step ${stepCount + 1}...`);
      if (isHalted) {
        await waitAndCloseEasyApplyModals(3000, false);
        return { success: false, reason: 'halted' };
      }
      stepCount++;

      const currentModal = window.LinkedInAutoFormFiller?.getModal() || modal;
      if (!currentModal || !document.contains(currentModal)) {
        if (window.LinkedInAutoFormFiller?.isApplicationSubmitted()) {
          log('🎉 Application submitted successfully!', 'success');
          await waitAndCloseEasyApplyModals(6000, false);
          return { success: true };
        }
        await sleep(1200);
        if (!window.LinkedInAutoFormFiller?.getModal()) {
          return { success: true };
        }
      }

      // Check CAPTCHA
      if (window.LinkedInAutoFormFiller?.checkCaptcha()) {
        playAudioChime();
        log('⚠️ CAPTCHA detected on application! Pausing for user verification...', 'warning');
        chrome.runtime.sendMessage({ action: 'CAPTCHA_ALERT' }).catch(() => {});
        while (window.LinkedInAutoFormFiller?.checkCaptcha() && !isHalted) {
          await sleep(2000);
        }
      }

      // Check if already on submitted confirmation
      if (window.LinkedInAutoFormFiller?.isApplicationSubmitted(currentModal)) {
        log('🎉 Confirmation detected: Application submitted!', 'success');
        await waitAndCloseEasyApplyModals(6000, false);
        return { success: true };
      }

      const prevSig = window.LinkedInAutoFormFiller?.getStepSignature?.(currentModal) || '';

      // Fill current step
      const fillRes = window.LinkedInAutoFormFiller?.fillCurrentStep(profile, settings) || { filled: 0, unhandledRequired: [] };
      log(`Step ${stepCount}: Auto-filled ${fillRes.filled} fields.`, 'info');

      // Check for unhandled required questions
      if (fillRes.unhandledRequired && fillRes.unhandledRequired.length > 0) {
        playAudioChime();
        const unhandledLabels = fillRes.unhandledRequired.map(u => u.label).filter(Boolean).join(', ');
        log(`⚠️ Unknown required question: "${unhandledLabels || 'Question'}". Pausing for manual input...`, 'warning');
        chrome.runtime.sendMessage({
          action: 'STALL_ALERT',
          question: unhandledLabels || 'Screening question requires manual input'
        }).catch(() => {});

        isStalledForUser = true;
        updateFloatingPill('⚠️ Please fill required question & click Next');

        while (isStalledForUser && !isHalted) {
          await sleep(1500);
          const activeModal = window.LinkedInAutoFormFiller?.getModal();
          if (!activeModal || window.LinkedInAutoFormFiller?.isApplicationSubmitted(activeModal)) {
            isStalledForUser = false;
            break;
          }
          const recheck = window.LinkedInAutoFormFiller?.fillCurrentStep(profile, settings);
          if (!recheck?.unhandledRequired || recheck.unhandledRequired.length === 0) {
            isStalledForUser = false;
            log('User input detected! Resuming auto-apply flow...', 'info');
            break;
          }
        }
      }

      await humanDelay(Math.max(1100, settings?.stepDelayMs || 1100));
      await waitIfPaused(`Easy Apply Step ${stepCount}...`);
      if (isHalted) {
        await waitAndCloseEasyApplyModals(3000, false);
        return { success: false, reason: 'halted' };
      }

      // Advance or Submit
      const advRes = await window.LinkedInAutoFormFiller?.advanceOrSubmit(currentModal, settings);
      if (advRes?.action === 'submitted') {
        log('Clicked Submit application button! Waiting for confirmation...', 'info');
        const waitRes = await waitAndCloseEasyApplyModals(8500, true);
        if (waitRes?.errorToast || waitRes?.notSubmitted) {
          await sleep(1500);
          return { success: false, reason: 'submission_error' };
        }
        await sleep(1600);
        return { success: true };
      } else if (advRes?.action === 'review_pause') {
        log('⏸️ Auto-Submit disabled: paused on Review step for manual submit.', 'info');
        isStalledForUser = true;
        updateFloatingPill('⏸️ Click Submit in modal to finish');
        while (isStalledForUser && !isHalted) {
          await sleep(1500);
          const activeModal = window.LinkedInAutoFormFiller?.getModal();
          if (!activeModal) {
            isStalledForUser = false;
            return { success: true };
          }
          if (window.LinkedInAutoFormFiller?.isApplicationSubmitted(activeModal)) {
            isStalledForUser = false;
            await waitAndCloseEasyApplyModals(6000, false);
            return { success: true };
          }
        }
        return { success: false, reason: 'halted' };
      } else if (advRes?.action === 'advanced') {
        log(`Advanced Step ${stepCount}...`, 'info');
        await sleep(1500);

        const afterModal = window.LinkedInAutoFormFiller?.getModal();
        if (!afterModal || window.LinkedInAutoFormFiller?.isApplicationSubmitted(afterModal)) {
          log('🎉 Application submitted successfully!', 'success');
          await waitAndCloseEasyApplyModals(7500, true);
          return { success: true };
        }

        const errors = window.LinkedInAutoFormFiller?.getValidationErrors?.(afterModal) || [];
        const newSig = window.LinkedInAutoFormFiller?.getStepSignature?.(afterModal) || '';
        if (errors.length > 0 || (prevSig && newSig === prevSig)) {
          consecutiveUnchanged++;
          log(`⚠️ Form step validation stalled (${errors[0] || 'step unchanged'}). Attempt ${consecutiveUnchanged}/2.`, 'warning');
          if (consecutiveUnchanged >= 2) {
            await waitAndCloseEasyApplyModals(3500, false);
            return { success: false, reason: 'unresolved_fields' };
          }
        } else {
          consecutiveUnchanged = 0;
        }
      } else {
        consecutiveUnchanged++;
        if (consecutiveUnchanged >= 2) {
          log('⚠️ Could not find Next/Submit button in Easy Apply modal. Closing & saving.', 'warning');
          await waitAndCloseEasyApplyModals(3500, false);
          return { success: false, reason: 'unresolved_fields' };
        }
        await sleep(1200);
      }
    }

    if (window.LinkedInAutoFormFiller?.isApplicationSubmitted()) {
      await waitAndCloseEasyApplyModals(6000, false);
      return { success: true };
    }

    await waitAndCloseEasyApplyModals(3500, false);
    return { success: false, reason: 'max_steps_exceeded' };
  }

  function extractCardJobId(card) {
    if (!card) return null;
    try {
      // 0. Modern LinkedIn SDUI componentkey ("job-card-component-ref-<JOB_ID>")
      const compKey = card.getAttribute('componentkey') || '';
      if (compKey && /(?:job-card-component-ref|job|posting)/i.test(compKey)) {
        const m = compKey.match(/(\d{6,14})/);
        if (m) return m[1];
      }

      // 1. Direct job data attributes on card (NEVER use generic 'id' or ember IDs)
      const dataAttrs = ['data-job-id', 'data-occludable-job-id', 'data-entity-urn', 'data-chameleon-result-urn'];
      for (const attrName of dataAttrs) {
        const val = card.getAttribute(attrName);
        if (val) {
          const m = val.match(/\d{6,14}/);
          if (m) return m[0];
        }
      }

      // 2. Job data attributes on child elements
      const childWithAttr = card.querySelector('[data-job-id], [data-occludable-job-id], [data-entity-urn], [data-chameleon-result-urn]');
      if (childWithAttr) {
        for (const attrName of dataAttrs) {
          const val = childWithAttr.getAttribute(attrName);
          if (val) {
            const m = val.match(/\d{6,14}/);
            if (m) return m[0];
          }
        }
      }

      // 3. Raw href attribute on job title link or job view link
      // CRITICAL: NEVER use a.href which resolves to window.location! Use a.getAttribute('href')!
      const jobLinks = card.querySelectorAll(
        'a.job-card-list__title--link, a.job-card-container__link, a[href*="/jobs/view/"], a[href*="currentJobId="], a[data-control-name="job_card_click"]'
      );
      for (const a of jobLinks) {
        const rawHref = a.getAttribute('href') || '';
        if (!rawHref || rawHref === '#') continue;
        const m1 = rawHref.match(/\/jobs\/view\/(\d{6,14})/);
        if (m1) return m1[1];
        const m2 = rawHref.match(/[?&]currentJobId=(\d{6,14})/);
        if (m2) return m2[1];
      }

      if (card.tagName === 'A') {
        const rawHref = card.getAttribute('href') || '';
        const m1 = rawHref.match(/\/jobs\/view\/(\d{6,14})/);
        if (m1) return m1[1];
        const m2 = rawHref.match(/[?&]currentJobId=(\d{6,14})/);
        if (m2) return m2[1];
      }

      // Fallback: any link inside card with /jobs/view/ or currentJobId= in raw attribute
      const allRawLinks = card.querySelectorAll('a[href]');
      for (const a of allRawLinks) {
        const rawHref = a.getAttribute('href') || '';
        const m1 = rawHref.match(/\/jobs\/view\/(\d{6,14})/);
        if (m1) return m1[1];
        const m2 = rawHref.match(/[?&]currentJobId=(\d{6,14})/);
        if (m2) return m2[1];
      }
    } catch (_) {}
    return null;
  }

  function extractCardFallbackKey(card) {
    const lines = extractCardLines(card);
    if (lines.length === 0) return null;
    const raw = lines.slice(0, 3).join('|').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!raw || raw.length < 4) return null;
    let hash = 0;
    for (let i = 0; i < raw.length; i++) {
      hash = ((hash << 5) - hash) + raw.charCodeAt(i);
      hash |= 0;
    }
    return `sdui_${Math.abs(hash)}`;
  }

  function detectCurrentPageNumber() {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const startParam = parseInt(urlParams.get('start'), 10);
      if (!isNaN(startParam) && startParam >= 0) {
        return Math.floor(startParam / 25) + 1;
      }
      const pageParam = parseInt(urlParams.get('page'), 10);
      if (!isNaN(pageParam) && pageParam >= 1) {
        return pageParam;
      }
    } catch (_) {}
    return 1;
  }

  function isScrollableY(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    try {
      if (el.scrollHeight <= el.clientHeight + 20 || el.clientHeight <= 150) return false;
      const oy = window.getComputedStyle(el).overflowY;
      return oy === 'auto' || oy === 'scroll' || oy === 'overlay' || el.classList.contains('scaffold-layout__list');
    } catch (_) {
      return false;
    }
  }

  function findScrollableAncestor(el, detailsPane = null) {
    if (!el) return null;
    let p = el;
    while (p && p !== document.body && p !== document.documentElement) {
      if ((!detailsPane || !detailsPane.contains(p)) && isScrollableY(p)) {
        return p;
      }
      p = p.parentElement;
    }
    return null;
  }

  function getJobListContainer() {
    const detailsPane = getDetailsPane();

    // 1. Modern SDUI LazyColumn left list container (check self, descendants, and ancestors)
    const sduiListCol = document.querySelector('div[data-testid="lazy-column"][componentkey="SearchResultsMainContent"]');
    if (sduiListCol) {
      if (isScrollableY(sduiListCol)) return sduiListCol;
      const ancestorScroller = findScrollableAncestor(sduiListCol, detailsPane);
      if (ancestorScroller) return ancestorScroller;
      const innerScroller = Array.from(sduiListCol.querySelectorAll('div')).find(isScrollableY);
      if (innerScroller) return innerScroller;
      return sduiListCol;
    }

    // 2. Traverse up from an actual rendered job card (most accurate across Classic & SDUI)
    const renderedCards = getRenderedJobCards();
    if (renderedCards.length > 0) {
      const scroller = findScrollableAncestor(renderedCards[0], detailsPane);
      if (scroller) return scroller;
    }

    // 3. Direct modern & classic LinkedIn left rail containers (MUST actually be scrollable!)
    const selectors = [
      '.scaffold-layout__list',
      'div.scaffold-layout__list',
      '.scaffold-layout__list-container',
      '.jobs-search-results-list',
      '.jobs-search-results-list__list',
      'div[data-view-name*="search-results"]',
      'div[class*="jobs-search-results"]',
      'div[class*="scaffold-layout__list"]'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.scrollHeight > el.clientHeight + 20 && el.clientHeight > 150) {
        const oy = window.getComputedStyle(el).overflowY;
        if (oy !== 'hidden') return el;
      }
    }

    // 4. Fallback: scan card anchors across document
    const sample = Array.from(document.querySelectorAll(
      '[role="button"][componentkey^="job-card-component-ref-"], div[data-view-name="job-card"], div[data-job-id], [data-occludable-job-id], li.jobs-search-results__list-item, a[href*="/jobs/view/"], a[href*="currentJobId="]'
    )).find(el => !isInsideDetailsPaneOrNav(el, detailsPane));
    if (sample) {
      const scroller = findScrollableAncestor(sample, detailsPane);
      if (scroller) return scroller;
    }

    // Never return a non-scrollable element; fallback to window
    return window;
  }

  async function scrollListToTop() {
    const listContainer = getJobListContainer();
    try {
      if (listContainer && listContainer !== window && listContainer.scrollTo) {
        listContainer.scrollTo({ top: 0, behavior: 'instant' });
      }
    } catch (_) {}
    try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch (_) {}
    if (document.documentElement) document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
    await sleep(800);
  }

  function isNonJobElement(el) {
    if (!el) return true;
    const text = (el.innerText || el.textContent || '').toLowerCase();
    if (text.includes('are these results helpful') ||
        text.includes('see jobs where you\'re a top applicant') ||
        text.includes('try premium') ||
        text.includes('activate premium') ||
        text.includes('get job alerts for this search') ||
        text.includes('explore collaborative articles') ||
        text.includes('how ai search works') ||
        text.includes('how promoted jobs are ranked') ||
        text.includes('your job alert')) {
      return true;
    }
    return false;
  }

  function getRenderedJobCards() {
    const deduped = [];
    const seenKeys = new Set();
    const detailsPane = getDetailsPane();
    const detailsRect = detailsPane ? detailsPane.getBoundingClientRect() : null;
    const enforceLeftHalfGeometry = Boolean(detailsRect && detailsRect.width >= 240 && detailsRect.left > 240);

    function tryAddCard(cardEl, allowFallbackKey = false) {
      if (!cardEl || isInsideDetailsPaneOrNav(cardEl, detailsPane)) return;
      if (isNonJobElement(cardEl)) return;
      if (!isElementVisible(cardEl)) return;

      if (enforceLeftHalfGeometry) {
        try {
          const r = cardEl.getBoundingClientRect();
          if (r.width > 0 && r.left >= detailsRect.left - 15) return;
        } catch (_) {}
      }

      const jid = extractCardJobId(cardEl);
      let key = jid ? `id_${jid}` : null;
      if (!key && allowFallbackKey) {
        key = extractCardFallbackKey(cardEl);
      }
      if (!key) return;

      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        deduped.push(cardEl);
      }
    }

    // Tier 0: Modern LinkedIn SDUI Job Cards (<div role="button" componentkey="job-card-component-ref-<JOB_ID>">)
    const sduiCardElements = Array.from(document.querySelectorAll(
      '[role="button"][componentkey^="job-card-component-ref-"], div[componentkey^="job-card-component-ref-"], [data-testid="lazy-column"][componentkey="SearchResultsMainContent"] [role="button"][componentkey]'
    ));
    for (const el of sduiCardElements) {
      if (el.tagName === 'BUTTON') continue;
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      if (aria.startsWith('dismiss')) continue;
      const cardEl = el.closest('[role="button"][componentkey^="job-card-component-ref-"]') || el;
      tryAddCard(cardEl, false);
    }

    // Tier 1: Invariant Job Link Discovery (both /jobs/view/ and raw ?currentJobId=)
    const candidateLinks = Array.from(document.querySelectorAll(
      'a.job-card-list__title--link, a.job-card-container__link, a[href*="/jobs/view/"], a[href*="currentJobId="], a[data-control-name="job_card_click"]'
    ));

    for (const link of candidateLinks) {
      if (isInsideDetailsPaneOrNav(link, detailsPane)) continue;
      const rawHref = link.getAttribute('href') || '';
      if (!rawHref || rawHref === '#') continue;

      const cardContainer = link.closest(
        'li.jobs-search-results__list-item, li.scaffold-layout__list-item, li[data-occludable-job-id], [data-occludable-job-id], div.job-card-container, div[data-view-name="job-card"], div[role="button"][componentkey^="job-card-component-ref-"], div[data-job-id], div.artdeco-entity-lockup, div.base-card, div[data-entity-urn*="jobPosting"], li, div[role="listitem"]'
      ) || link.closest('li') || link.parentElement?.parentElement || link;

      tryAddCard(cardContainer, false);
    }

    // Tier 2: Explicit Job Card Container Selectors (covers SDUI cards without standard anchor links)
    const explicitCardSelectors = [
      '[data-view-name="job-card"]',
      'div[data-job-id]',
      '[data-occludable-job-id]',
      'li.jobs-search-results__list-item',
      'div.job-card-container',
      'div.base-card[data-entity-urn]'
    ];

    const explicitElements = Array.from(document.querySelectorAll(explicitCardSelectors.join(', ')));
    for (const el of explicitElements) {
      const cardEl = el.closest('li.jobs-search-results__list-item, li.scaffold-layout__list-item, [data-view-name="job-card"], [role="button"][componentkey^="job-card-component-ref-"]') || el;
      tryAddCard(cardEl, true);
    }

    // Tier 3: Generic list items only when containing a resolvable numeric job ID
    const genericListItems = Array.from(document.querySelectorAll(
      'li.scaffold-layout__list-item, .jobs-search-results-list li, div.artdeco-entity-lockup[data-job-id]'
    ));
    for (const el of genericListItems) {
      tryAddCard(el, false);
    }

    return deduped;
  }

  function isJobAlreadyApplied(jobId, card) {
    if (jobId && appliedJobIdSet.has(String(jobId))) return true;
    if (!card) return false;
    const appliedBadge = card.querySelector('.job-card-container__footer-job-state, [data-test-job-card-applied]');
    if (appliedBadge && /\bapplied\b/i.test(appliedBadge.textContent || '')) return true;
    const textElements = Array.from(card.querySelectorAll('span, li, div, p, time'));
    return textElements.some(el => {
      if (el.children.length > 1) return false;
      const t = (el.textContent || '').trim().toLowerCase();
      return t === 'applied' ||
             /^applied\s+(?:\d+|just|today|yesterday|on\s|moments?\s)/i.test(t);
    });
  }

  function selectJobCard(card) {
    if (!card) return;
    let clickable = card;
    if (!card.matches?.('[role="button"][componentkey^="job-card-component-ref-"]')) {
      const samePaneLink = card.querySelector('a[href*="currentJobId="]:not([target="_blank"])');
      const titleLink = card.querySelector('a.job-card-list__title--link:not([target="_blank"]), a.job-card-container__link:not([target="_blank"]), a[href*="/jobs/view/"]:not([target="_blank"])');
      const cardSurface = card.querySelector('[role="button"][componentkey^="job-card-component-ref-"], [data-view-name="job-card"], .job-card-container, .job-card-list__entity-lockup, div[data-job-id], .artdeco-entity-lockup') || card;

      clickable = samePaneLink || cardSurface;
      if (!samePaneLink && titleLink && !card.matches('[data-view-name="job-card"]')) {
        clickable = titleLink;
      }
    }

    // Never click inside the card's "Dismiss" button!
    if (clickable && clickable.tagName === 'BUTTON' && (clickable.getAttribute('aria-label') || '').toLowerCase().includes('dismiss')) {
      clickable = card;
    }

    // For SDUI <div role="button"> cards, clicking the non-dismiss title <p>/<span> bubbles through
    // both inner SDUI wrappers and the outer role="button" without hitting any button/link
    if (clickable === card && card.matches?.('[role="button"][componentkey^="job-card-component-ref-"]')) {
      const innerTitleTarget = Array.from(card.querySelectorAll('p span[aria-hidden="true"], p'))
        .find(el => isElementVisible(el) && !el.closest('button, a'));
      if (innerTitleTarget) {
        clickable = innerTitleTarget;
      }
    }

    try {
      if (typeof clickable.focus === 'function') clickable.focus();
      const mouseEventInit = { bubbles: true, cancelable: true, view: window };
      clickable.dispatchEvent(new MouseEvent('mousedown', mouseEventInit));
      clickable.dispatchEvent(new MouseEvent('mouseup', mouseEventInit));
      if (typeof clickable.click === 'function') {
        clickable.click();
      } else {
        clickable.dispatchEvent(new MouseEvent('click', mouseEventInit));
      }
    } catch (_) {}
  }

  function evaluateFilterCriteria(jobData, settings = {}, profile = {}, options = {}) {
    const {
      jobTitle = '',
      company = '',
      location = '',
      salaryText = '',
      descText = '',
      badgeText = ''
    } = jobData;
    const stage = options.stage || 'all';
    const isExternal = stage === 'external';
    const srcLabel = isExternal ? ' (from external company page)' : '';
    const fullText = `${jobTitle}\n${badgeText}\n${descText}`;
    const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const fail = (returnCode, reasonKey, message, logType = 'info') => {
      log(message, logType);
      chrome.runtime.sendMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: reasonKey } }).catch(() => {});
      return { passed: false, returnCode, reason: reasonKey, reqExp: null };
    };

    if (stage === 'all' || stage === 'pre_external') {
      // 0. Blocked Companies / Agency Blacklist Check
      const blockedCompaniesStr = settings?.blockedCompanies || '';
      if (blockedCompaniesStr) {
        const blockedTokens = blockedCompaniesStr.toLowerCase().split(/[,|]/).map(t => t.trim()).filter(t => t.length > 1);
        const compLower = (company || '').toLowerCase();
        const matchedBlocked = blockedTokens.find(token => compLower.includes(token));
        if (matchedBlocked) {
          return fail('skipped_company', 'company', `⏭️ Skipped: "${jobTitle}" at "${company}" matches blocked company filter ("${matchedBlocked}").`);
        }
      }

      // 0.1 AI Gig, Micro-Task & Annotation Spam Shield
      if (settings?.blockAiSpam !== false) {
        const titleLower = (jobTitle || '').toLowerCase();
        const companyLower = (company || '').toLowerCase();
        const hourlyDollarRegex = /\$\s*\d+(?:\.\d+)?\s*(?:\/|\s*per\s*)h(?:ou)?r/i;
        const hasHourlyDollar = hourlyDollarRegex.test(jobTitle) || hourlyDollarRegex.test(salaryText);

        const spamCompanies = [
          'crossing hurdles', 'outlier', 'remotasks', 'dataannotation', 'alignerr',
          'mindrift', 'oneforma', 'invisible technologies', 'appen', 'telus international',
          'welocalize', 'clickworker', 'toloka'
        ];
        const matchedSpamCompany = spamCompanies.find(sc => companyLower.includes(sc));

        const gigTitleKeywords = [
          'annotator', 'annotation', 'data annotator', 'data reviewer', 'ai reviewer',
          'ai data reviewer', 'content reviewer', 'data labeler', 'data labeling',
          'labeler', 'labeling', 'ai trainer', 'model trainer', 'data trainer',
          'rlhf', 'prompt evaluator', 'ai evaluator', 'transcriptionist', 'transcription',
          'data entry', 'form filling', 'crowdworker', 'micro task', 'microtask'
        ];
        const matchedGigKeyword = gigTitleKeywords.find(kw => new RegExp(`\\b${escapeRegex(kw)}\\b`, 'i').test(titleLower));

        if (hasHourlyDollar || matchedSpamCompany || matchedGigKeyword) {
          const flagReason = hasHourlyDollar ? 'Hourly dollar rate ($/hr) detected' :
                             matchedSpamCompany ? `Spam agency "${company}"` :
                             `AI labeling/gig keyword "${matchedGigKeyword}" in title`;
          return fail('skipped_ai_spam', 'ai_spam', `🛡️ Skipped AI Gig Spam: "${jobTitle}" at "${company}" (${flagReason}).`, 'warning');
        }
      }

      // 0.2 Strict Job Title Relevance Filter
      if (settings?.matchTitleRelevance !== false) {
        const targetQueryRaw = (settings?.targetJobQuery || profile?.work?.targetRole?.jobTitle || 'Data Analyst').toLowerCase().trim();
        const targetQueries = targetQueryRaw.split(/[,;]/).map(q => q.trim()).filter(Boolean);
        const titleLower = (jobTitle || '').toLowerCase();

        const matchesAnyTarget = targetQueries.some(tQuery => {
          if (tQuery.includes('analyst') || tQuery.includes('analytics')) {
            return /\b(analyst|analytics|analysis|bi\b|business intelligence|reporting|insights|mis\b|data)\b/i.test(titleLower);
          }
          if (tQuery.includes('developer') || tQuery.includes('engineer')) {
            return /\b(developer|engineer|software|sde|swe|programmer)\b/i.test(titleLower);
          }
          const filler = ['and', 'the', 'for', 'with', 'remote', 'in', 'at', 'jobs', 'job'];
          const targetTokens = tQuery.split(/\s+/).map(t => t.replace(/[^a-z0-9]/g, '')).filter(t => t.length > 2 && !filler.includes(t));
          return targetTokens.length === 0 || targetTokens.some(tok => titleLower.includes(tok));
        });

        if (!matchesAnyTarget) {
          return fail('skipped_title_relevance', 'title_relevance', `🎯 Skipped: "${jobTitle}" does not match target role "${targetQueryRaw}" (Title Relevance Filter).`);
        }
      }

      // 0.4 Strict Location Filter (Target City + Remote Only, Countrywide India Matching)
      if (settings?.strictLocation !== false) {
        const locLower = (location || '').toLowerCase();
        const rawTarget = (settings?.targetLocation || '').toLowerCase().trim();
        const isRemote = locLower.includes('remote') || fullText.toLowerCase().includes('remote') || fullText.toLowerCase().includes('work from home');

        const targetTokens = rawTarget.split(/[,|]/).map(t => t.trim()).filter(t => t.length > 1);
        const isNationwideIndia = targetTokens.length === 0 ||
                                  targetTokens.includes('india') ||
                                  rawTarget === 'india' ||
                                  rawTarget === 'all india' ||
                                  rawTarget === 'any' ||
                                  rawTarget === '';

        let isCityMatch = isNationwideIndia;
        if (!isCityMatch) {
          isCityMatch = targetTokens.some(t => {
            if (t === 'bangalore' || t === 'bengaluru') {
              return locLower.includes('bangalore') || locLower.includes('bengaluru') || fullText.toLowerCase().includes('bengaluru');
            }
            if (t === 'delhi' || t === 'ncr' || t === 'gurgaon' || t === 'gurugram' || t === 'noida') {
              return locLower.includes('delhi') || locLower.includes('ncr') || locLower.includes('gurgaon') || locLower.includes('gurugram') || locLower.includes('noida');
            }
            if (t === 'hyderabad') return locLower.includes('hyderabad');
            if (t === 'mumbai' || t === 'pune') return locLower.includes(t);
            return locLower.includes(t);
          });
        }

        if (!isRemote && !isCityMatch) {
          return fail('skipped_location', 'location', `⏭️ Skipped: "${jobTitle}" at "${location}" is outside target location and not Remote.`);
        }
      }
    }

    let reqExp = null;
    if (stage === 'all' || stage === 'post_linkedin' || stage === 'external') {
      // 0.3 Blacklist / Negative Keywords
      const blacklistStr = settings?.blacklistKeywords || 'intern, unpaid, bpo, telecaller, faculty, teaching, night shift, annotator, annotation, reviewer, labeler, labeling, ai trainer, rlhf, evaluator, transcription, data entry, crossing hurdles, outlier, remotasks, alignerr';
      const blacklistTokens = blacklistStr.toLowerCase().split(/[,|]/).map(t => t.trim()).filter(t => t.length > 1);

      const matchedBlacklist = blacklistTokens.find(token => {
        if (!token) return false;
        const regex = new RegExp(`\\b${escapeRegex(token)}\\b`, 'i');
        return regex.test(fullText);
      });

      if (matchedBlacklist) {
        return fail('skipped_blacklist', 'blacklist', `⏭️ Skipped: "${jobTitle}" matches blacklist keyword "${matchedBlacklist}"${srcLabel}.`);
      }

      // 1. Salary Check
      const minSalaryFloor = settings?.minMonthlySalary !== undefined ? settings.minMonthlySalary : 25000;
      const sal = parseMonthlySalary(salaryText);
      if (sal && sal.maxMonthly < minSalaryFloor) {
        return fail('skipped_salary', 'salary', `⏭️ Skipped: "${jobTitle}" salary (₹${sal.maxMonthly.toLocaleString()}/mo) below ₹${minSalaryFloor.toLocaleString()} floor${srcLabel}.`);
      }

      // 2. Seniority Tag Check (LinkedIn official badge & Title level)
      const lowerBadge = badgeText.toLowerCase();
      const isSeniorBadge = lowerBadge.includes('mid-senior') || lowerBadge.includes('director') || lowerBadge.includes('executive');
      const isSeniorTitle = /\b(director|head of|vp|vice president)\b/i.test(jobTitle);
      if (isSeniorBadge || isSeniorTitle) {
        if (!/\b(junior|jr\.|trainee|associate)\b/i.test(jobTitle)) {
          const reasonDetail = isSeniorTitle ? 'Executive / VP title' : badgeText;
          return fail('skipped_senior_badge', 'senior', `⏭️ Skipped: "${jobTitle}" has senior level (${reasonDetail})${srcLabel}.`);
        }
      }

      // 3. Experience Requirement Check (Hybrid: Badge + Regex)
      const userExp = settings?.userYearsExp !== undefined ? settings.userYearsExp : 1;
      reqExp = parseExperienceRequirement(jobTitle, descText, badgeText);

      if (reqExp !== null && reqExp > userExp) {
        return fail('skipped_experience', 'experience', `⏭️ Skipped: "${jobTitle}" requires ${reqExp}+ years experience (Profile: ${userExp} yr)${srcLabel}.`);
      }

      if (reqExp === null && settings?.unlistedExpAction === 'skip') {
        return fail('skipped_unlisted_exp', 'experience', `⏭️ Skipped: "${jobTitle}" has no experience listed (Policy: Skip)${srcLabel}.`);
      }
    }

    return { passed: true, reqExp };
  }

  async function processJobCard(card, profile, settings) {
    if (isHalted) return 'halted';

    // 1. Extract unique job ID or deterministic SDUI card key
    const rawJid = extractCardJobId(card);
    const jobId = rawJid || extractCardFallbackKey(card) || `li_job_${Date.now()}`;

    // Fast Skip: Permanent check against already-applied listings
    if (isJobAlreadyApplied(jobId, card)) {
      log(`⏭️ Skipped: Job #${jobId} already applied.`, 'info');
      chrome.runtime.sendMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'already_applied' } }).catch(() => {});
      return 'skipped_already_applied';
    }

    // Fast Skip: Already processed in current session run
    if (processedJobIds.has(String(jobId))) {
      return 'already_processed';
    }

    await persistProcessedJobId(jobId);

    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const originalOutline = card.style.outline;
    card.style.outline = '2px solid #0a66c2';

    try {
      // Snapshot previous details pane state BEFORE clicking card so we don't inspect stale details!
      const prevPane = getDetailsPane();
      const prevPaneTitle = extractPaneHeadingText(prevPane);
      const prevUrlJobId = new URLSearchParams(window.location.search).get('currentJobId');
      const expectedTitle = extractCardTitleHint(card);

      // Click card to load right-side details cleanly
      selectJobCard(card);

      // Wait for details pane to actually switch & render
      const { detailsPane, desc } = await waitForJobDetails(card, jobId, prevUrlJobId, prevPaneTitle, expectedTitle, 4500);
      const scope = detailsPane || getDetailsPane();

      const { jobTitle, company, location } = extractJobMetadata(scope, card);
      const badgesEl = scope ? scope.querySelector('.job-details-jobs-unified-top-card__job-insight, .jobs-unified-top-card__job-insight') : null;

      const badgeText = badgesEl ? badgesEl.textContent.trim() : '';
      let descText = desc ? (desc.innerText || desc.textContent || '') : '';
      if (descText.trim().length < 100 && scope) {
        const fullPaneText = (scope.innerText || scope.textContent || '').trim();
        if (fullPaneText.length > descText.trim().length) descText = fullPaneText.slice(0, 6000);
      }
      const salaryText = extractSalaryTextFromScope(scope, descText);
      const jobUrl = /^\d{6,14}$/.test(String(jobId)) ? `https://www.linkedin.com/jobs/view/${jobId}/` : window.location.href;

      log(`🔍 Inspecting: "${jobTitle}" at "${company}" (${location})`, 'info');

      // Safety: skip if extracted title is a non-job banner
      const bannerTitles = ['are these results helpful', 'see jobs where', 'try premium', 'activate premium', 'get job alerts', 'how ai search works', 'how promoted jobs'];
      if (!jobTitle || bannerTitles.some(b => jobTitle.toLowerCase().includes(b))) {
        log(`⏭️ Skipped: Detected non-job banner element as card ("${jobTitle}"). Ignoring.`, 'info');
        return 'skipped_banner';
      }

      // Stage 1 pre-screen: Blocked companies, AI spam, Title relevance, Strict location
      const preRes = evaluateFilterCriteria({ jobTitle, company, location, salaryText, descText, badgeText }, settings, profile, { stage: 'pre_external' });
      if (!preRes.passed) {
        return preRes.returnCode;
      }

      // Inspect apply button early so External Apply ↗ links can be opened & verified strictly on the company website
      const applyInfo = inspectApplyButton(scope, card);

      if (applyInfo.type === 'already_applied') {
        log(`⏭️ Skipped: "${jobTitle}" is already applied on LinkedIn.`, 'info');
        chrome.runtime.sendMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'already_applied' } }).catch(() => {});
        return 'skipped_already_applied';
      }

      await waitIfPaused(`Inspecting "${jobTitle.slice(0, 32)}"...`);
      if (isHalted) return 'halted';

      // Subcase B1: External "Apply ↗" with External JD Verification (open Apply, handle cookies, read & match external JD BEFORE saving)
      if (applyInfo.type === 'company_site' && !settings?.easyApplyOnly && settings?.dualStrategy !== false && settings?.verifyExternalJD !== false) {
        log(`🌐 Opening external Apply ↗ for "${jobTitle}" at "${company}" (handling cookies & checking JD)...`, 'info');

        let extRes = null;
        while (!isHalted) {
          await waitIfPaused(`Opening external link for "${jobTitle.slice(0, 28)}"...`);
          if (isHalted) return 'halted';

          if (!applyInfo.hasExternalUrl && applyInfo.element) {
            await new Promise(resolve => chrome.runtime.sendMessage({ action: 'ARM_EXTERNAL_TAB_WATCH' }, () => resolve()));
            triggerClick(applyInfo.element);
          }

          extRes = await new Promise((resolve) => {
            chrome.runtime.sendMessage({
              action: 'INSPECT_EXTERNAL_JOB',
              payload: {
                targetUrl: applyInfo.url,
                rawHref: applyInfo.rawHref || '',
                hasExternalUrl: Boolean(applyInfo.hasExternalUrl),
                fallbackUrl: jobUrl,
                jobTitle,
                company
              }
            }, (resp) => {
              if (chrome.runtime.lastError) {
                resolve({ status: 'blocked', reason: chrome.runtime.lastError.message, finalUrl: applyInfo.url || jobUrl });
              } else {
                resolve(resp || { status: 'empty', reason: 'No response from external inspector', finalUrl: applyInfo.url || jobUrl });
              }
            });
          });

          if (extRes?.status === 'paused_retry') {
            await waitIfPaused(`Paused on external job "${jobTitle.slice(0, 28)}"...`);
            continue;
          }
          break;
        }

        if (isHalted || extRes?.status === 'halted') {
          return 'halted';
        }

        if (extRes.cookieClicked > 0) {
          log(`🍪 Handled ${extRes.cookieClicked} cookie/overlay prompt(s) on external portal.`, 'info');
        }

        if (extRes.status === 'expired') {
          log(`⏭️ Skipped: "${jobTitle}" external posting is closed/expired (${extRes.reason}).`, 'info');
          chrome.runtime.sendMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'unrecognized' } }).catch(() => {});
          return 'skipped_external_expired';
        }

        if (extRes.status === 'blocked' || extRes.status === 'empty') {
          log(`⚠️ External site blocked/unreadable (${extRes.reason}). Saving for manual review!`, 'warning');
          if (settings?.saveToLinkedInProfile !== false) {
            triggerLinkedInNativeSave(scope);
            await sleep(500);
          }
          chrome.runtime.sendMessage({
            action: 'SAVE_JOB',
            job: {
              jobId,
              title: jobTitle,
              company,
              location,
              salary: extRes.salaryText || salaryText,
              url: extRes.finalUrl || applyInfo.url || jobUrl,
              reason: `⚠️ External Blocked: ${extRes.reason || 'Manual Review'}`
            }
          }).catch(() => {});
          return 'saved_external_blocked';
        }

        // Strict JD verification from external page text (keep LinkedIn jobTitle to avoid portal header false-positives)
        const extFilter = evaluateFilterCriteria({
          jobTitle,
          company,
          location,
          salaryText: extRes.salaryText || '',
          descText: extRes.description || '',
          badgeText: ''
        }, settings, profile, { stage: 'external' });

        if (!extFilter.passed) {
          return extFilter.returnCode;
        }

        const saveReason = (extFilter.reqExp === null && settings?.unlistedExpAction === 'save')
          ? 'Unlisted Experience (External Verified)'
          : 'Criteria Matched (External Verified)';

        log(`✅ External JD matched! Saving "${jobTitle}" at "${company}"...`, 'success');
        if (settings?.saveToLinkedInProfile !== false) {
          triggerLinkedInNativeSave(scope);
          await sleep(500);
        }
        chrome.runtime.sendMessage({
          action: 'SAVE_JOB',
          job: {
            jobId,
            title: jobTitle,
            company,
            location,
            salary: extRes.salaryText || salaryText,
            url: extRes.finalUrl || applyInfo.url || jobUrl,
            reason: saveReason
          }
        }).catch(() => {});
        return 'saved_company_site';
      }

      // Stage 2 filter for Easy Apply (or fallback external without external inspection)
      const liFilter = evaluateFilterCriteria({ jobTitle, company, location, salaryText, descText, badgeText }, settings, profile, { stage: 'post_linkedin' });
      if (!liFilter.passed) {
        return liFilter.returnCode;
      }
      const reqExp = liFilter.reqExp;

      log(`🎯 Criteria matched for "${jobTitle}"! Checking apply type...`, 'success');

      // Subcase A: "Easy Apply" -> AUTO-APPLY
      if (applyInfo.type === 'easy_apply') {
        if (reqExp === null && settings?.unlistedExpAction === 'save') {
          log(`📋 Experience unlisted: Saving "${jobTitle}" for manual review as configured.`, 'info');
          if (settings?.saveToLinkedInProfile !== false) {
            triggerLinkedInNativeSave(scope);
            await sleep(500);
          }
          chrome.runtime.sendMessage({
            action: 'SAVE_JOB',
            job: { jobId, title: jobTitle, company, location, salary: salaryText, url: jobUrl, reason: 'Unlisted Experience (Manual Review)' }
          }).catch(() => {});
          return 'saved_unlisted_exp';
        }

        log(`🚀 "Easy Apply" found! Starting application for "${jobTitle}"...`, 'info');
        triggerClick(applyInfo.element);

        const result = await executeEasyApplyFlow(profile, settings, applyInfo.element);
        if (result.reason === 'halted') {
          return 'halted';
        }
        if (result.success) {
          chrome.runtime.sendMessage({
            action: 'JOB_APPLIED',
            job: { jobId, title: jobTitle, company, location, salary: salaryText, url: jobUrl }
          }).catch(() => {});
        } else {
          const failDetail = result.reason === 'unresolved_fields' ? 'Unresolved Questions' :
                             result.reason === 'max_steps_exceeded' ? 'Multi-Step Limit' :
                             result.reason === 'submission_error' ? 'LinkedIn Submit Error (Retry Later)' :
                             (result.reason || 'Manual Review');
          log(`⚠️ Could not auto-complete application for "${jobTitle}" (${failDetail}).`, 'warning');
          log(`📋 Auto-saving to "Saved Jobs" for manual completion so opportunity is not lost!`, 'info');
          if (settings?.saveToLinkedInProfile !== false) {
            triggerLinkedInNativeSave(scope);
            await sleep(500);
          }
          chrome.runtime.sendMessage({
            action: 'SAVE_JOB',
            job: {
              jobId,
              title: jobTitle,
              company,
              location,
              salary: salaryText,
              url: jobUrl,
              reason: `⚠️ Incomplete: ${failDetail}`
            }
          }).catch(() => {});
        }
        return result.success ? 'applied' : 'saved_incomplete';
      }

      // Subcase B2: External "Apply" (when Easy Apply Only OR external inspection disabled)
      if (applyInfo.type === 'company_site') {
        if (settings?.easyApplyOnly || settings?.dualStrategy === false) {
          log(`⏭️ Skipped: "${jobTitle}" requires application on external company site (Easy Apply Only mode active).`, 'info');
          chrome.runtime.sendMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'easy_apply' } }).catch(() => {});
          return 'skipped_external';
        }
        log(`📋 Criteria matched! Saving external company site job: "${jobTitle}" at "${company}".`, 'info');
        if (settings?.saveToLinkedInProfile !== false) {
          triggerLinkedInNativeSave(scope);
          await sleep(500);
        }
        chrome.runtime.sendMessage({
          action: 'SAVE_JOB',
          job: { jobId, title: jobTitle, company, location, salary: salaryText, url: applyInfo.url || jobUrl, reason: 'Criteria Matched (Company Site)' }
        }).catch(() => {});
        return 'saved_company_site';
      }

      // Subcase C: Unrecognized apply button
      log(`⏭️ Skipped: No active apply button found for "${jobTitle}".`, 'info');
      chrome.runtime.sendMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'unrecognized' } }).catch(() => {});
      return 'skipped_unrecognized';
    } finally {
      card.style.outline = originalOutline;
    }
  }

  async function waitForPageTransition(prevHref, prevFirstKey, maxWaitMs = 5000) {
    const start = Date.now();
    await sleep(800);
    while (Date.now() - start < maxWaitMs) {
      if (window.location.href !== prevHref) {
        await sleep(1200);
        return true;
      }
      const cards = getRenderedJobCards();
      if (cards.length > 0) {
        const firstKey = extractCardJobId(cards[0]) || extractCardFallbackKey(cards[0]) || '';
        if (firstKey && firstKey !== prevFirstKey) {
          await sleep(600);
          return true;
        }
      }
      await sleep(300);
    }
    return false;
  }

  function looksLikePaginationStrip(el) {
    if (!el) return false;
    const testId = (el.getAttribute('data-testid') || '').toLowerCase();
    if (testId.startsWith('pagination-')) return true;
    const aria = (el.getAttribute('aria-label') || '').toLowerCase();
    const href = el.getAttribute('href') || '';
    if (aria.includes('page') || aria.includes('next') || href.includes('start=')) return true;
    const navParent = el.closest('[data-testid="pagination-controls-list"], .artdeco-pagination, [aria-label*="pagination" i], .jobs-search-pagination, [data-view-name*="pagination"], [role="navigation"], nav, ul') || el.parentElement;
    if (navParent) {
      if (navParent.querySelector('[data-testid="pagination-controls-list"], [data-testid^="pagination-indicator-"]')) return true;
      const siblingTexts = Array.from(navParent.querySelectorAll('button, a')).map(b => (b.textContent || '').trim().toLowerCase());
      return siblingTexts.includes('next') || siblingTexts.includes('1') || siblingTexts.some(t => t.startsWith('next'));
    }
    return false;
  }

  async function navigateToNextPage(currentPageNum = 1) {
    log('Searching for Next Page of job results...', 'info');

    const prevHref = window.location.href;
    const beforeCards = getRenderedJobCards();
    const prevFirstKey = beforeCards.length > 0
      ? (extractCardJobId(beforeCards[0]) || extractCardFallbackKey(beforeCards[0]) || '')
      : '';

    // Smooth scroll down the jobs list container and window to ensure pagination renders
    const listContainer = getJobListContainer();
    if (listContainer && listContainer !== window && listContainer.scrollTo) {
      listContainer.scrollTo({ top: listContainer.scrollHeight || 10000, behavior: 'smooth' });
    }
    try { window.scrollTo({ top: document.body?.scrollHeight || 10000, behavior: 'smooth' }); } catch (_) {}
    await sleep(1500);

    function isSafePaginationElement(el) {
      if (!el || !isElementVisible(el)) return false;
      // CRITICAL: Must NOT be inside the top nav bar, message overlay, details pane, filter bar, or modals
      if (el.closest('header, nav.global-nav, .global-nav, #msg-overlay, .msg-overlay-list-bubble, aside, dialog, [data-testid="dialog"], [role="dialog"], .scaffold-layout__detail, [data-view-name="job-details"], [data-sdui-screen*="SemanticJobDetails"], .search-reusables__filters-bar-grouping, #search-reusables__filters-bar, [role="toolbar"]')) {
        return false;
      }
      return true;
    }

    const targetPageNum = (currentPageNum || 1) + 1;

    // Strategy 1: Check SDUI pagination wrapper (ul[data-testid="pagination-controls-list"].parentElement holds both 1 2 3 and sibling Next) or classic container
    const sduiPagList = document.querySelector('[data-testid="pagination-controls-list"]');
    const sduiPagWrapper = (sduiPagList && sduiPagList.parentElement && isSafePaginationElement(sduiPagList.parentElement))
      ? sduiPagList.parentElement
      : null;

    const paginationContainer = sduiPagWrapper || document.querySelector(
      '.artdeco-pagination, [aria-label*="pagination" i], .jobs-search-pagination, [data-view-name*="pagination"], .jobs-search-results-list__pagination, div[class*="pagination"], nav[class*="pagination"], ul[class*="pagination"], .scaffold-layout__list-pagination'
    );

    if (paginationContainer && isSafePaginationElement(paginationContainer)) {
      const pageButtons = Array.from(paginationContainer.querySelectorAll('button, a')).filter(isSafePaginationElement);

      // 1A. Check for next page number button (e.g. "2" if current is 1)
      const targetBtn = pageButtons.find(b => {
        const txt = b.textContent?.trim();
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        return txt === String(targetPageNum) || aria === `page ${targetPageNum}` || aria.includes(`page ${targetPageNum}`);
      });
      if (targetBtn && !targetBtn.disabled && targetBtn.getAttribute('aria-disabled') !== 'true') {
        log(`Navigating to Page ${targetPageNum} via page button...`, 'info');
        triggerClick(targetBtn);
        await waitForPageTransition(prevHref, prevFirstKey);
        await scrollListToTop();
        return true;
      }

      // 1B. Check for "Next" / "Next >" button in container
      const nextBtn = pageButtons.find(b => {
        const testId = (b.getAttribute('data-testid') || '').toLowerCase();
        const txt = (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        return testId === 'pagination-controls-next-button-visible' ||
               b.classList.contains('artdeco-pagination__button--next') ||
               txt === 'next' || txt.startsWith('next') || txt === 'next >' ||
               aria === 'next' || aria.includes('next page') || aria === 'view next page';
      });
      if (nextBtn) {
        const isDisabled = nextBtn.disabled ||
                           nextBtn.getAttribute('aria-disabled') === 'true' ||
                           nextBtn.classList.contains('artdeco-button--disabled') ||
                           nextBtn.classList.contains('disabled');
        if (isDisabled) {
          log('Reached the last page of results (Next button is disabled).', 'info');
          return false;
        }
        log('Navigating to next page of results...', 'info');
        triggerClick(nextBtn);
        await waitForPageTransition(prevHref, prevFirstKey);
        await scrollListToTop();
        return true;
      }
    }

    // Strategy 2: Direct Search for Page Number or "Next >" inside verified pagination strip
    const searchScope = document.querySelector('[componentkey="SearchResultsMainContent"], .scaffold-layout__list, main, [class*="search-results"]') || document;
    const candidateButtons = Array.from(searchScope.querySelectorAll('button, a'))
      .filter(b => isSafePaginationElement(b) && looksLikePaginationStrip(b));

    // 2A. Find Page Number button (e.g. "2")
    const docTargetBtn = candidateButtons.find(b => {
      const txt = b.textContent?.trim();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase();
      return txt === String(targetPageNum) || aria === `page ${targetPageNum}` || aria.includes(`page ${targetPageNum}`);
    });
    if (docTargetBtn && !docTargetBtn.disabled && docTargetBtn.getAttribute('aria-disabled') !== 'true') {
      log(`Navigating to Page ${targetPageNum} via page number...`, 'info');
      triggerClick(docTargetBtn);
      await waitForPageTransition(prevHref, prevFirstKey);
      await scrollListToTop();
      return true;
    }

    // 2B. Find "Next >" button
    const docNextBtn = candidateButtons.find(b => {
      const testId = (b.getAttribute('data-testid') || '').toLowerCase();
      const txt = (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase();
      return testId === 'pagination-controls-next-button-visible' ||
             b.classList.contains('artdeco-pagination__button--next') ||
             txt === 'next' || txt.startsWith('next') || txt === 'next >' ||
             aria === 'next' || aria.includes('next page') || aria === 'view next page';
    });
    if (docNextBtn) {
      const isDisabled = docNextBtn.disabled ||
                         docNextBtn.getAttribute('aria-disabled') === 'true' ||
                         docNextBtn.classList.contains('artdeco-button--disabled') ||
                         docNextBtn.classList.contains('disabled');
      if (isDisabled) {
        log('Reached the last page of results (Next button is disabled).', 'info');
        return false;
      }
      log('Navigating to next page of results...', 'info');
      triggerClick(docNextBtn);
      await waitForPageTransition(prevHref, prevFirstKey);
      await scrollListToTop();
      return true;
    }

    log('Reached the last page of results (no further pages found).', 'info');
    return false;
  }

  async function crawlCurrentPage(profile, settings, maxJobs, pageNum = 1) {
    // 1. Guarantee scroll is at the very top at the start of every page
    await scrollListToTop();

    const processedThisPage = new Set();
    let consecutiveNoNewCards = 0;
    let scrollCycles = 0;
    const MAX_PAGE_CYCLES = 40; // Maximum scrolling passes per page (sufficient for 25+ cards)
    const MAX_CARDS_PER_PAGE = 60;
    let cardsEvaluatedLoop = 0;

    const initialCards = getRenderedJobCards();
    log(`📋 Page ${pageNum}: Detected ${initialCards.length} initial job cards at top.`, 'info');

    while (!isHalted && scrollCycles < MAX_PAGE_CYCLES && cardsEvaluatedLoop < MAX_CARDS_PER_PAGE) {
      await waitIfPaused(`📄 Crawling Page ${pageNum}...`);
      if (isHalted) break;

      // 1. Check if session has been stopped or capped
      const freshData = await chrome.storage.local.get(['autoApplySession']);
      if (!freshData.autoApplySession?.isRunning) {
        isHalted = true;
        break;
      }
      const freshStats = freshData.autoApplySession?.stats || {};
      const totalProcessed = (freshStats.applied || 0) + (freshStats.saved || 0);
      if (maxJobs > 0 && totalProcessed >= maxJobs) {
        isHalted = true;
        break;
      }

      // Guard: Never interact with background cards while an Easy Apply / Application sent modal is covering the page
      if (window.LinkedInAutoFormFiller?.hasOpenModal?.()) {
        await waitAndCloseEasyApplyModals(5000, false);
      }

      // 2. Always query LIVE DOM cards so post-apply React re-renders never leave stale detached elements
      let rawCards = getRenderedJobCards();
      if (rawCards.length === 0 && cardsEvaluatedLoop > 0) {
        await sleep(600);
        rawCards = getRenderedJobCards();
      }

      // 3. Pick ONLY the NEXT unprocessed live card (one-by-one from top to bottom!)
      let nextItem = null;
      for (const card of rawCards) {
        const jid = extractCardJobId(card);
        const cardKey = jid ? String(jid) : (extractCardFallbackKey(card) || '');
        if (cardKey && !processedThisPage.has(cardKey)) {
          nextItem = { card, cardKey };
          break;
        }
      }

      // 4. Evaluate that next card cleanly, then loop back to re-query live DOM for the next card below it
      if (nextItem) {
        consecutiveNoNewCards = 0;
        processedThisPage.add(nextItem.cardKey);
        cardsEvaluatedLoop++;

        try {
          const status = await processJobCard(nextItem.card, profile, settings);
          if (status !== 'already_processed') {
            await humanDelay(settings.stepDelayMs || 1000);
          }
        } catch (cardErr) {
          log(`⚠️ Error evaluating card: ${cardErr.message}. Skipping to next job...`, 'warning');
          chrome.runtime.sendMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'unrecognized' } }).catch(() => {});
          try { nextItem.card.style.outline = ''; } catch (_) {}
        }
        continue;
      }

      // No unprocessed cards left in currently mounted chunk — scroll down to load more / reach pagination
      consecutiveNoNewCards++;
      if (isHalted) break;

      const activeContainer = getJobListContainer();
      const hasSplitLeftCol = Boolean(document.querySelector('[componentkey="SearchResultsMainContent"]'));
      const pagVisible = Boolean(
        Array.from(document.querySelectorAll('[data-testid="pagination-controls-list"], [data-testid="pagination-controls-next-button-visible"], .artdeco-pagination'))
          .find(el => isElementVisible(el))
      );

      let isAtBottom = false;
      if (activeContainer && activeContainer !== window && activeContainer.scrollHeight > activeContainer.clientHeight + 20) {
        isAtBottom = (activeContainer.scrollTop + activeContainer.clientHeight) >= (activeContainer.scrollHeight - 80);
      } else if (!hasSplitLeftCol && rawCards.length === 0) {
        const scrollY = window.scrollY || document.documentElement?.scrollTop || document.body?.scrollTop || 0;
        const innerH = window.innerHeight;
        const totalH = Math.max(document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0);
        isAtBottom = (scrollY + innerH) >= (totalH - 120);
      }

      if (scrollCycles >= 2 && (isAtBottom || pagVisible) && consecutiveNoNewCards >= 2) {
        break;
      }

      scrollCycles++;
      const prevScroll = (activeContainer && activeContainer !== window && activeContainer.scrollTop) ? activeContainer.scrollTop : (window.scrollY || 0);
      const prevLastTop = rawCards.length > 0 ? rawCards[rawCards.length - 1].getBoundingClientRect().top : null;

      if (activeContainer && activeContainer !== window) {
        if (activeContainer.scrollBy) {
          activeContainer.scrollBy({ top: 400, behavior: 'smooth' });
        } else if (activeContainer.scrollTop !== undefined) {
          activeContainer.scrollTop += 400;
        }
      }
      if (!hasSplitLeftCol) {
        try { window.scrollBy({ top: 400, behavior: 'smooth' }); } catch (_) {}
      }

      if (rawCards.length > 0) {
        try {
          rawCards[rawCards.length - 1].scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (_) {}
      }

      await sleep(1200);

      const currScroll = (activeContainer && activeContainer !== window && activeContainer.scrollTop) ? activeContainer.scrollTop : (window.scrollY || 0);
      const currCardsAfterScroll = getRenderedJobCards();
      const hasNewUnprocessed = currCardsAfterScroll.some(c => {
        const k = extractCardJobId(c) || extractCardFallbackKey(c) || '';
        return k && !processedThisPage.has(String(k));
      });
      const currLastTop = rawCards.length > 0 && document.contains(rawCards[rawCards.length - 1])
        ? rawCards[rawCards.length - 1].getBoundingClientRect().top
        : null;
      const movedVisually = prevLastTop !== null && currLastTop !== null && Math.abs(currLastTop - prevLastTop) > 10;

      if (!hasNewUnprocessed && currScroll === prevScroll && !movedVisually) {
        consecutiveNoNewCards++;
        if (consecutiveNoNewCards >= 3 && scrollCycles >= 2) break;
      }
    }

    log(`✅ Completed Page ${pageNum}: Scanned ${processedThisPage.size} jobs.`, 'info');
    return processedThisPage.size;
  }

  async function runCrawlLoop() {
    if (isRunning || isLaunching) return;
    isLaunching = true;

    // Check tab authorization
    try {
      const auth = await new Promise(resolve => {
        chrome.runtime.sendMessage({ action: 'CHECK_CRAWLER_TAB' }, resp => {
          if (chrome.runtime.lastError) resolve({ isAllowed: false });
          else resolve(resp);
        });
        setTimeout(() => resolve({ isAllowed: false }), 2500);
      });
      if (!auth || !auth.isAllowed) {
        console.log('[LinkedIn Auto-Applier] Tab is not the active session tab. Crawler will remain idle.');
        isLaunching = false;
        return;
      }
    } catch (_) {
      isLaunching = false;
      return;
    }

    isRunning = true;
    isLaunching = false;
    isHalted = false;

    log('Starting LinkedIn Auto-Applier crawler loop...', 'info');
    await loadProcessedJobIds();

    try {
      const data = await chrome.storage.local.get(['userProfile', 'autoApplySession']);
      const profile = data.userProfile || {};
      const session = data.autoApplySession || {};
      isPaused = Boolean(session.isPaused);
      const settings = session.settings || profile.autoApplierSettings || {};
      const maxJobs = settings.maxJobsPerSession || 0; // 0 = uncapped
      await waitIfPaused('Resuming Auto-Apply...');
      if (isHalted) return;

      // Guard 1: If landed on global search /search/results/ (Pic 1), auto-click "Jobs" pill or "Show all" Jobs link to transition to /jobs/search-results/ (Pic 2)
      if (window.location.pathname.includes('/search/results/')) {
        log('🔍 Global search results detected (/search/results/). Clicking "Jobs" tab...', 'info');
        updateFloatingPill('Clicking "Jobs" tab...');
        const controls = Array.from(document.querySelectorAll('a, button, label, div[aria-label="Filter by Jobs" i], input[aria-label="Filter by Jobs" i]'))
          .filter(el => el.tagName === 'INPUT' || isElementVisible(el));
        const showAllJobsLink = controls.find(el => {
          if (el.tagName !== 'A') return false;
          if (el.closest('header, nav.global-nav, .global-nav, #msg-overlay')) return false;
          const href = el.getAttribute('href') || '';
          const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
          return /\/jobs\/search/i.test(href) && txt.includes('show all');
        });
        const jobsPill = showAllJobsLink || controls.find(el => {
          if (el.closest('header, nav.global-nav, .global-nav, #msg-overlay')) return false;
          const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
          const aria = (el.getAttribute('aria-label') || '').toLowerCase();
          return aria === 'filter by jobs' || aria === 'jobs' || txt === 'jobs';
        });
        if (jobsPill) {
          triggerClick(jobsPill);
          await sleep(3200);
        } else {
          const currentQuery = session.queryQueue?.[session.currentQueryIndex] || settings.targetJobQuery || profile.work?.targetRole?.jobTitle || 'Data Analyst';
          window.location.href = buildLinkedInSearchUrl(currentQuery, settings);
          return;
        }
      }

      // Guard 2: If currently on a standalone /jobs/view/ page (with NO search cards rendered), redirect back to search results
      if (window.location.pathname.includes('/jobs/view') && getRenderedJobCards().length === 0) {
        log('⚠️ Detected standalone job view page (/jobs/view/). Redirecting back to search results...', 'warning');
        updateFloatingPill('Redirecting to search page...');
        const currentQuery = session.queryQueue?.[session.currentQueryIndex] || settings.targetJobQuery || profile.work?.targetRole?.jobTitle || 'Data Analyst';
        const searchUrl = buildLinkedInSearchUrl(currentQuery, settings);
        chrome.runtime.sendMessage({ action: 'REDIRECT_TO_SEARCH' }).catch(() => {});
        await sleep(1500);
        window.location.href = searchUrl;
        return;
      }

      await scrollListToTop();
      let emptyWaitCount = 0;
      let currentPageNumber = detectCurrentPageNumber();

      while (!isHalted) {
        const currentData = await chrome.storage.local.get(['autoApplySession']);
        const currentStats = currentData.autoApplySession?.stats || { scanned: 0, applied: 0, saved: 0, skipped: 0 };
        const totalProcessed = (currentStats.applied || 0) + (currentStats.saved || 0);

        if (maxJobs > 0 && totalProcessed >= maxJobs) {
          log(`🎯 Session cap reached (${totalProcessed} jobs applied/saved).`, 'success');
          playAudioChime();
          chrome.runtime.sendMessage({ action: 'SESSION_COMPLETED', summary: currentStats }).catch(() => {});
          updateFloatingPill(`🎉 Completed ${totalProcessed} jobs!`, true);
          break;
        }

        // Standalone page guard inside loop (skip when split-view left-rail cards remain mounted under SPA overlay)
        if (window.location.pathname.includes('/jobs/view') && getRenderedJobCards().length === 0) {
          log('⚠️ Detected standalone job view page (/jobs/view/). Redirecting back to search results...', 'warning');
          updateFloatingPill('Redirecting to search page...');
          const currentQuery = session.queryQueue?.[session.currentQueryIndex] || settings.targetJobQuery || profile.work?.targetRole?.jobTitle || 'Data Analyst';
          const searchUrl = buildLinkedInSearchUrl(currentQuery, settings);
          chrome.runtime.sendMessage({ action: 'REDIRECT_TO_SEARCH' }).catch(() => {});
          await sleep(1500);
          window.location.href = searchUrl;
          return;
        }

        // Check if job listings have rendered on the page
        const existingCards = getRenderedJobCards();

        if (existingCards.length === 0) {
          emptyWaitCount++;
          if (emptyWaitCount <= 6) {
            log(`Waiting for LinkedIn job listings to load (${emptyWaitCount}/6)...`, 'info');
            await sleep(3000);
            continue;
          }
          log('⚠️ No job listings found on this page after 6 attempts. Checking next steps...', 'warning');
          const hasNext = await navigateToNextPage(currentPageNumber);
          if (!hasNext) {
            log('No further pages found for current search query.', 'info');
            const finalData = await chrome.storage.local.get(['autoApplySession']);
            chrome.runtime.sendMessage({ action: 'QUERY_RESULTS_FINISHED', summary: finalData.autoApplySession?.stats }).catch(() => {});
            break;
          }
          emptyWaitCount = 0;
          currentPageNumber = detectCurrentPageNumber();
          continue;
        }

        emptyWaitCount = 0;

        log(`📄 Crawling search results Page ${currentPageNumber}...`, 'info');
        updateFloatingPill(`📄 Crawling Page ${currentPageNumber}...`);

        const scannedOnPage = await crawlCurrentPage(profile, settings, maxJobs, currentPageNumber);

        await waitIfPaused('Searching for next page...');
        if (isHalted) break;

        const hasNext = await navigateToNextPage(currentPageNumber);
        if (!hasNext) {
          log('No further pages found for current search query.', 'info');
          const finalData = await chrome.storage.local.get(['autoApplySession']);
          chrome.runtime.sendMessage({ action: 'QUERY_RESULTS_FINISHED', summary: finalData.autoApplySession?.stats }).catch(() => {});
          break;
        }

        const detectedNext = detectCurrentPageNumber();
        if (detectedNext > currentPageNumber) {
          currentPageNumber = detectedNext;
        } else {
          currentPageNumber++;
        }
        await sleep(2500);
      }
    } catch (err) {
      log(`Error in crawl loop: ${err.message}`, 'error');
    } finally {
      isRunning = false;
      isPaused = false;
      log('LinkedIn Auto-Applier crawler stopped.', 'info');
    }
  }

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'HALT_SESSION') {
      isHalted = true;
      isRunning = false;
      isPaused = false;
      isStalledForUser = false;
      removeFloatingPill();
      log('Session halted by user request.', 'warning');
      sendResponse({ status: 'halted' });
      return true;
    }
    if (request.action === 'PAUSE_STATE_CHANGED') {
      isPaused = Boolean(request.isPaused);
      const pill = document.getElementById('linkedin-auto-applier-pill');
      if (pill) {
        const pillText = pill.querySelector('#pill-text');
        if (pillText) pillText.textContent = isPaused ? '⏸ Paused — Click Resume' : '▶️ Resuming Auto-Apply...';
        syncFloatingPillState(pill, false);
      } else if (isRunning) {
        updateFloatingPill(isPaused ? '⏸ Paused — Click Resume' : '▶️ Resuming Auto-Apply...');
      }
      sendResponse({ status: isPaused ? 'paused' : 'resumed' });
      return true;
    }
    if (request.action === 'PLAY_ALERT_CHIME') {
      playAudioChime();
      sendResponse({ status: 'played' });
      return true;
    }
  });

  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === 'local' && changes.autoApplySession) {
      const newSession = changes.autoApplySession.newValue;
      const oldSession = changes.autoApplySession.oldValue;
      if (newSession) {
        isPaused = Boolean(newSession.isRunning && newSession.isPaused);
        const pill = document.getElementById('linkedin-auto-applier-pill');
        if (pill && isRunning) {
          const pillText = pill.querySelector('#pill-text');
          if (isPaused && pillText) pillText.textContent = '⏸ Paused — Click Resume';
          syncFloatingPillState(pill, false);
        }
      }
      if (newSession && newSession.isRunning && !isRunning) {
        // Delay slightly so if tabs.update is reloading the page, the dying page unloads rather than racing
        const launchedSessionId = newSession.sessionId;
        setTimeout(() => {
          if (!isRunning && !isHalted) {
            chrome.storage.local.get(['autoApplySession'], (res) => {
              if (res?.autoApplySession?.isRunning && res.autoApplySession.sessionId === launchedSessionId && !isRunning) {
                runCrawlLoop();
              }
            });
          }
        }, 1600);
      } else if (newSession && !newSession.isRunning && isRunning) {
        isHalted = true;
      } else if (newSession && oldSession && newSession.sessionId !== oldSession.sessionId && isRunning) {
        isHalted = true;
      }
    }
  });

  chrome.storage.local.get(['autoApplySession'], (res) => {
    if (res?.autoApplySession?.isRunning) {
      log('Resuming active auto-apply session on page load...', 'info');
      setTimeout(runCrawlLoop, 2000);
    }
  });

  console.log('[LinkedIn Auto-Applier] Core applier engine loaded.');
})();
