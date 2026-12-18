/**
 * LinkedIn Auto-Applier - External Career Site Inspector
 * Runs on demand inside opened external application tabs across main frames and iframes
 * to resolve safety interstitials, accept/dismiss cookie consent banners, expand full job
 * descriptions cleanly (excluding nav/header/footer chrome), and detect expired/blocked gates.
 */

(function () {
  if (typeof window !== 'undefined' && window.__LinkedInExtInspector) return;

  function queryAllDeep(selector, root = document) {
    const results = [];
    const seen = new Set();

    function collect(scope) {
      if (!scope || typeof scope.querySelectorAll !== 'function') return;
      try {
        const direct = scope.querySelectorAll(selector);
        for (const el of direct) {
          if (!seen.has(el)) {
            seen.add(el);
            results.push(el);
          }
        }
      } catch (_) {}

      try {
        const allNodes = scope.querySelectorAll('*');
        for (const node of allNodes) {
          if (node.shadowRoot) {
            collect(node.shadowRoot);
          }
        }
      } catch (_) {}
    }

    collect(root);
    return results;
  }

  function isVisible(el) {
    if (!el) return false;
    try {
      const win = el.ownerDocument?.defaultView || window;
      const style = win.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
      if (el.offsetWidth > 0 || el.offsetHeight > 0) return true;
      const rect = el.getBoundingClientRect?.();
      if (rect && rect.width > 0 && rect.height > 0) return true;
      const rects = el.getClientRects?.();
      if (rects && rects.length > 0 && rects[0].width > 0) return true;
    } catch (_) {}
    return false;
  }

  function getHostContextNode(el) {
    if (!el) return null;
    try {
      const rootNode = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
      if (rootNode && rootNode.host) return rootNode.host;
    } catch (_) {}
    return el;
  }

  function safeClick(el) {
    if (!el) return false;
    try {
      if (typeof el.focus === 'function') el.focus();
      if (typeof el.click === 'function') {
        el.click();
        return true;
      }
      const win = el.ownerDocument?.defaultView || window;
      const MouseEvt = win.MouseEvent || Event;
      el.dispatchEvent(new MouseEvt('click', { bubbles: true, cancelable: true }));
      return true;
    } catch (_) {
      return false;
    }
  }

  const EXPLICIT_COOKIE_SELECTORS = [
    '#onetrust-accept-btn-handler',
    'button.onetrust-accept-btn-handler',
    '#accept-recommended-btn-handler',
    '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
    '#CybotCookiebotDialogBodyButtonAccept',
    '#didomi-notice-agree-button',
    '.osano-cm-accept-all',
    '.qc-cmp2-summary-buttons button[mode="primary"]',
    '.cky-btn-accept',
    '.cm-btn-accept-all',
    '#truste-consent-button',
    '.truste-button1',
    '[data-cookiefirst-action="accept"]',
    '[data-automation-id="legalNoticeAcceptButton"]',
    '[data-testid="uc-accept-all-button"]',
    '[data-testid="cookie-policy-dialog-accept-button"]',
    'button[data-testid*="accept-all" i]',
    'button[id*="accept" i][id*="cookie" i]',
    'button[id*="allow" i][id*="cookie" i]'
  ];

  const CONSENT_BUTTON_RE = /^(?:accept(?:\s+all)?(?:\s+cookies?)?|allow(?:\s+all)?(?:\s+cookies?)?|allow\s+all|i\s+accept|i\s+agree|agree(?:\s+to\s+all)?|agree\s*&?\s*proceed|accept\s*&\s*continue|accept\s+and\s+continue|accept\s+and\s+close|continue\s+without\s+accepting|got\s+it|ok,?\s*got\s+it|ok|yes,?\s*i\s+agree|understand)$/i;
  const FORBIDDEN_BUTTON_RE = /\b(?:reject|decline|manage|settings|customize|customise|preferences|necessary only|sign in|log in|login|register|create account|apply|submit|save job|verify|human|captcha|delete|remove)\b/i;

  const COOKIE_CONTAINER_SELECTOR = [
    '#onetrust-consent-sdk',
    '#CybotCookiebotDialog',
    '#didomi-host',
    '#usercentrics-root',
    '#truste-consent-track',
    '[data-automation-id*="cookie" i]',
    '[data-automation-id*="consent" i]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[aria-modal="true"]',
    '[id*="cookie" i]',
    '[class*="cookie" i]',
    '[data-testid*="cookie" i]',
    '[id*="consent" i]',
    '[class*="consent" i]',
    '[id*="gdpr" i]',
    '[class*="gdpr" i]',
    '[id*="privacy" i]',
    '[class*="privacy" i]',
    '[class*="cmp" i]',
    '[class*="banner" i]',
    'aside'
  ].join(', ');

  function hasCookieContext(el) {
    const hostEl = getHostContextNode(el);
    const rootNode = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
    if (rootNode && rootNode.host) {
      const hostIdCls = `${rootNode.host.id || ''} ${rootNode.host.className || ''}`.toLowerCase();
      if (/cookie|consent|usercentrics|privacy|gdpr|onetrust|didomi/.test(hostIdCls)) {
        return true;
      }
      const shadowTxt = (rootNode.textContent || '').slice(0, 1500).toLowerCase();
      if (/cookie|consent|privacy|gdpr|tracking/.test(shadowTxt)) {
        return true;
      }
      if (rootNode.host.closest?.(COOKIE_CONTAINER_SELECTOR)) {
        return true;
      }
    }
    const container = el.closest?.(COOKIE_CONTAINER_SELECTOR) || hostEl?.closest?.(COOKIE_CONTAINER_SELECTOR);
    if (!container) return false;
    const containerTxt = (container.innerText || container.textContent || '').slice(0, 1500).toLowerCase();
    return /cookie|consent|privacy|gdpr|tracking|personaliz/.test(containerTxt);
  }

  function handleSafetyRedirect() {
    try {
      const host = (window.location.hostname || '').toLowerCase();
      const path = (window.location.pathname || '').toLowerCase();
      if (!host.includes('linkedin.com') || !path.includes('/safety/go')) {
        return { isSafetyPage: false, redirectUrl: null };
      }

      const params = new URLSearchParams(window.location.search || '');
      const paramUrl = params.get('url');
      if (paramUrl && /^https?:\/\//i.test(paramUrl)) {
        return { isSafetyPage: true, redirectUrl: paramUrl };
      }

      const anchors = Array.from(document.querySelectorAll('a[href^="http"]')).filter(a => {
        const href = a.getAttribute('href') || '';
        return href && !/\/\/(?:[^/]+\.)?linkedin\.com\b/i.test(href) && isVisible(a);
      });
      if (anchors.length > 0) {
        const href = anchors[0].getAttribute('href');
        safeClick(anchors[0]);
        return { isSafetyPage: true, redirectUrl: href };
      }

      const continueBtn = Array.from(document.querySelectorAll('a, button')).find(el => {
        if (!isVisible(el)) return false;
        const t = (el.innerText || el.textContent || '').trim().toLowerCase();
        return t === 'continue' || t.startsWith('continue to') || t.includes('proceed');
      });
      if (continueBtn) {
        safeClick(continueBtn);
      }
      return { isSafetyPage: true, redirectUrl: null };
    } catch (_) {
      return { isSafetyPage: false, redirectUrl: null };
    }
  }

  function acceptCookiesAndPopups() {
    const clickedLabels = [];
    const seenClicked = new Set();

    // 1. Explicit CMP selectors
    for (const sel of EXPLICIT_COOKIE_SELECTORS) {
      const candidates = queryAllDeep(sel);
      for (const btn of candidates) {
        if (!isVisible(btn) || seenClicked.has(btn)) continue;
        const txt = (btn.innerText || btn.textContent || btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
        if (FORBIDDEN_BUTTON_RE.test(txt)) continue;
        if (safeClick(btn)) {
          seenClicked.add(btn);
          clickedLabels.push(txt || sel);
        }
      }
    }

    // 2. Context-guarded generic cookie / consent / non-blocking overlay buttons
    const allControls = queryAllDeep('button, a[role="button"], input[type="button"], input[type="submit"], [role="button"]');
    for (const ctrl of allControls) {
      if (seenClicked.has(ctrl) || !isVisible(ctrl)) continue;
      if (ctrl.tagName === 'A' && ctrl.getAttribute('href') && !ctrl.getAttribute('href').startsWith('#') && !ctrl.getAttribute('href').startsWith('javascript:')) {
        continue;
      }

      const rawLabel = (
        ctrl.value ||
        ctrl.innerText ||
        ctrl.textContent ||
        ctrl.getAttribute?.('aria-label') ||
        ''
      ).replace(/\s+/g, ' ').trim();
      if (!rawLabel || rawLabel.length > 48 || FORBIDDEN_BUTTON_RE.test(rawLabel)) continue;

      if (CONSENT_BUTTON_RE.test(rawLabel) && hasCookieContext(ctrl)) {
        if (safeClick(ctrl)) {
          seenClicked.add(ctrl);
          clickedLabels.push(rawLabel);
        }
        continue;
      }

      // Close minor blocking newsletter / talent-community / cookie modals without touching real application dialogs
      const dialogAncestor = ctrl.closest?.('[role="dialog"], [role="alertdialog"], [aria-modal="true"]');
      if (dialogAncestor) {
        const dialogText = (dialogAncestor.innerText || dialogAncestor.textContent || '').slice(0, 800).toLowerCase();
        const isMinorOverlay = /cookie|privacy|newsletter|job alert|talent community|subscribe|updates/.test(dialogText) &&
          !/create account|sign in|password|workday|apply manually/.test(dialogText);
        const isCloseBtn = /^(?:no thanks|no,?\s*thanks|skip|close|dismiss|later|not now|×|✕|x)$/i.test(rawLabel) ||
          /^(?:close|dismiss)(?:\s+(?:banner|dialog|modal|popup|cookie))?$/i.test((ctrl.getAttribute?.('aria-label') || '').trim());
        if (isMinorOverlay && isCloseBtn && safeClick(ctrl)) {
          seenClicked.add(ctrl);
          clickedLabels.push(rawLabel || 'dismiss_overlay');
        }
      }
    }

    return { clickedCount: clickedLabels.length, labels: clickedLabels };
  }

  function expandDescriptions() {
    let expandedCount = 0;
    const expandCandidates = queryAllDeep('button, [role="button"], a[href="#"], summary');
    const EXPAND_RE = /^(?:read\s+more|show\s+more|see\s+more|view\s+more|view\s+full\s+description|more\s+details|full\s+job\s+description|\.\.\.\s*more)$/i;

    for (const el of expandCandidates) {
      if (expandedCount >= 5) break;
      if (!isVisible(el)) continue;
      if (el.closest('header, nav, footer, [role="navigation"], #onetrust-consent-sdk')) continue;
      if (el.tagName === 'A') {
        const href = (el.getAttribute('href') || '').trim();
        if (href && href !== '#' && !href.startsWith('javascript:')) continue;
      }

      const txt = (el.innerText || el.textContent || '').replace(/\u2026/g, '...').replace(/\s+/g, ' ').trim();
      const aria = (el.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (FORBIDDEN_BUTTON_RE.test(txt) || FORBIDDEN_BUTTON_RE.test(aria)) continue;
      if (/jobs|company|courses|articles|results/i.test(`${txt} ${aria}`)) continue;

      const isCollapsedAccordion = el.getAttribute?.('aria-expanded') === 'false' &&
        /\b(?:job\s*description|responsibilities|qualifications|requirements|details|overview)\b/i.test(`${txt} ${aria}`);

      if (EXPAND_RE.test(txt) || EXPAND_RE.test(aria) || isCollapsedAccordion) {
        if (safeClick(el)) {
          expandedCount++;
        }
      }
    }

    return { expandedCount };
  }

  const EXCLUDE_TEXT_SELECTOR = [
    'script', 'style', 'noscript', 'template', 'svg',
    'header', 'nav', 'footer',
    '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
    '#onetrust-consent-sdk', '#CybotCookiebotDialog', '#didomi-host', '#usercentrics-root',
    '#truste-consent-track', '[id*="cookie" i]', '[class*="cookie-banner" i]', '[class*="cookie-consent" i]'
  ].join(', ');

  const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'BR', 'HR', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SECTION', 'ARTICLE', 'HEADER', 'MAIN', 'BLOCKQUOTE']);

  function extractCleanTextFromRoot(rootEl) {
    if (!rootEl) return '';
    const chunks = [];

    function walk(node) {
      if (!node) return;
      if (node.nodeType === 3) {
        const val = (node.nodeValue ?? node.textContent ?? '').replace(/\s+/g, ' ');
        if (val.trim()) chunks.push(val);
        return;
      }
      const isEl = node.nodeType === 1 || typeof node.tagName === 'string';
      if (!isEl && node !== rootEl) return;
      if (node !== rootEl) {
        try {
          if (node.matches?.(EXCLUDE_TEXT_SELECTOR)) return;
        } catch (_) {}
        if (!isVisible(node)) return;
      }

      const isBlock = BLOCK_TAGS.has(node.tagName);
      if (isBlock) chunks.push('\n');

      const childList = node.childNodes && node.childNodes.length ? node.childNodes : (node.children || []);
      if (childList.length === 0 && node.nodeType === 1 && (node.innerText || node.textContent)) {
        const fallback = (node.innerText || node.textContent || '').trim();
        if (fallback) chunks.push(fallback);
      } else {
        for (const ch of childList) {
          walk(ch);
        }
      }

      if (node.shadowRoot) {
        walk(node.shadowRoot);
      }
      if (isBlock) chunks.push('\n');
    }

    try {
      walk(rootEl);
      return chunks.join(' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    } catch (_) {
      return (rootEl.innerText || rootEl.textContent || '').replace(/\s+/g, ' ').trim();
    }
  }

  function detectGateStatus(fullVisibleText, cleanedText) {
    const lowerFull = (fullVisibleText || '').toLowerCase();
    const lowerClean = (cleanedText || '').toLowerCase();

    // 1. CAPTCHA / Cloudflare / Anti-bot gate (NEVER attempt bypass)
    const hasCaptchaFrame = Boolean(
      queryAllDeep('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], iframe[src*="arkoselabs"], #cf-challenge-running, .cf-browser-verification, [data-sitekey]')
        .find(isVisible)
    );
    const hasBotText = lowerFull.length < 2500 && /\b(?:verify you are human|checking your browser before accessing|attention required!?\s*\|?\s*cloudflare|just a moment\.\.\.|enable javascript and cookies to continue|security challenge|pardon our interruption|unusual traffic)\b/i.test(lowerFull);
    if (hasCaptchaFrame || hasBotText) {
      return { status: 'blocked', reason: 'CAPTCHA or anti-bot verification detected' };
    }

    // 2. Expired / Closed job page
    const isExpiredText = /\b(?:this\s+job\s+is\s+no\s+longer\s+available|no\s+longer\s+available|job\s+(?:not\s+found|has\s+expired|is\s+closed|was\s+removed)|position\s+has\s+been\s+filled|requisition\s+is\s+closed|no\s+longer\s+accepting\s+applications|posting\s+has\s+expired|the\s+job\s+you\s+(?:are|'re)\s+looking\s+for\s+(?:could\s+not\s+be\s+found|is\s+no\s+longer)|404\s*[-–:]?\s*(?:page\s+)?not\s+found)\b/i.test(lowerClean);
    if (isExpiredText && lowerClean.length < 1800) {
      return { status: 'expired', reason: 'External job posting expired or closed' };
    }

    // 3. Login wall blocking JD
    const hasPasswordInput = Boolean(queryAllDeep('input[type="password"]').find(isVisible));
    const hasJdCues = /\b(?:responsibilities|qualifications|requirements|about\s+the\s+(?:job|role)|what\s+you(?:'ll|\s+will)\s+do|skills|job\s+description)\b/i.test(lowerClean);
    const hasAuthCue = /\b(?:sign\s+in|log\s+in|login|create\s+(?:an\s+)?account|forgot\s+password)\b/i.test(lowerFull);
    if ((hasPasswordInput || hasAuthCue) && lowerClean.length < 400 && !hasJdCues) {
      return { status: 'blocked', reason: 'Login wall required before viewing job details' };
    }

    return { status: 'ok', reason: null };
  }

  function extractExternalJobSnapshot() {
    const body = document.body;
    const fullVisibleText = (body?.innerText || body?.textContent || '').trim();

    const jdSelectors = [
      '[data-automation-id="jobPostingDescription"]',
      '[data-testid*="job-description" i]',
      '[data-testid*="jobDescription" i]',
      '#job-description',
      '#job_description',
      '#jobDescription',
      '.job-description',
      '.job__description',
      '.jobs-description',
      '.posting-page',
      '.iCIMS_MainWrapper',
      'article',
      'main',
      '[role="main"]'
    ];

    let bestDesc = '';
    for (const sel of jdSelectors) {
      const nodes = queryAllDeep(sel).filter(isVisible);
      for (const n of nodes) {
        const cleaned = extractCleanTextFromRoot(n);
        if (cleaned.length > bestDesc.length) {
          bestDesc = cleaned;
        }
      }
      if (bestDesc.length >= 250) break;
    }

    if (bestDesc.length < 150 && body) {
      const cleanedBody = extractCleanTextFromRoot(body);
      if (cleanedBody.length > bestDesc.length) {
        bestDesc = cleanedBody;
      }
    }

    const gate = detectGateStatus(fullVisibleText, bestDesc);

    const headingEl = queryAllDeep('[data-automation-id="jobPostingHeader"], h1').find(el => {
      if (!isVisible(el)) return false;
      const t = (el.innerText || el.textContent || '').trim();
      return t.length > 2 && t.length < 180;
    });
    const title = headingEl
      ? (headingEl.innerText || headingEl.textContent || '').replace(/\s+/g, ' ').trim()
      : (document.title || '').replace(/\s+/g, ' ').trim();

    const salaryMatch = bestDesc.match(/(?:(?:₹|rs\.?|inr)\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:k|l|lpa|lac|lakh|lakhs))?|\d+(?:\.\d+)?\s*(?:lpa|lakhs?|lac)\b|\b(?:salary|ctc|stipend|compensation|pay\s*range)\s*[:\-]\s*(?:₹|rs\.?|inr|\$)?\s*\d[\d,.\sklpa/-]{1,40})/i);
    const salaryText = salaryMatch ? salaryMatch[0].trim() : '';

    return {
      href: window.location.href,
      title,
      description: bestDesc.slice(0, 15000),
      salaryText,
      gateStatus: gate.status,
      gateReason: gate.reason,
      bodyTextLength: fullVisibleText.length
    };
  }

  window.__LinkedInExtInspector = {
    handleSafetyRedirect,
    acceptCookiesAndPopups,
    expandDescriptions,
    extractExternalJobSnapshot
  };
})();
