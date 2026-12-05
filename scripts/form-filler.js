/**
 * LinkedIn Auto-Applier - Form Filler Engine
 * Handles React synthetic event dispatching, Easy Apply modal multi-step progression,
 * unchecking "Follow company", CAPTCHA detection, and safe pause on unknown questions.
 */

(function () {
  if (typeof window !== 'undefined' && window.LinkedInAutoFormFiller) return;

  function setNativeValue(element, value) {
    if (!element) return;
    const stringVal = String(value ?? '');
    const previousValue = element.value;

    let valueSetter = null;
    const docWin = (element.ownerDocument && element.ownerDocument.defaultView) || window;

    if (element.tagName === 'INPUT') {
      const proto = docWin.HTMLInputElement ? docWin.HTMLInputElement.prototype : Object.getPrototypeOf(element);
      valueSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    } else if (element.tagName === 'TEXTAREA') {
      const proto = docWin.HTMLTextAreaElement ? docWin.HTMLTextAreaElement.prototype : Object.getPrototypeOf(element);
      valueSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    } else if (element.tagName === 'SELECT') {
      const proto = docWin.HTMLSelectElement ? docWin.HTMLSelectElement.prototype : Object.getPrototypeOf(element);
      valueSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    }

    if (valueSetter) {
      valueSetter.call(element, stringVal);
    } else {
      element.value = stringVal;
    }

    if (element._valueTracker && typeof element._valueTracker.setValue === 'function') {
      element._valueTracker.setValue(previousValue);
      element._valueTracker.setValue(stringVal);
    }
  }

  function setNativeChecked(element, checked = true) {
    if (!element || element.tagName !== 'INPUT') return;
    const previousChecked = element.checked;
    const docWin = (element.ownerDocument && element.ownerDocument.defaultView) || window;
    const proto = docWin.HTMLInputElement ? docWin.HTMLInputElement.prototype : Object.getPrototypeOf(element);
    const checkedSetter = Object.getOwnPropertyDescriptor(proto, 'checked')?.set;

    if (checkedSetter) {
      try {
        checkedSetter.call(element, checked);
      } catch (_) {}
    }
    element.checked = checked;

    if (element._valueTracker && typeof element._valueTracker.setValue === 'function') {
      element._valueTracker.setValue(previousChecked);
    }
  }

  function dispatchReactInput(element, value) {
    if (!element) return false;
    const docWin = (element.ownerDocument && element.ownerDocument.defaultView) || window;
    const FocusEvt = docWin.FocusEvent || Event;
    const InputEvt = docWin.InputEvent || Event;
    const Evt = docWin.Event || Event;

    if (typeof element.focus === 'function') element.focus();
    element.dispatchEvent(new FocusEvt('focus', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new FocusEvt('focusin', { bubbles: true, cancelable: true }));

    setNativeValue(element, value);

    element.dispatchEvent(new InputEvt('input', { bubbles: true, cancelable: true, inputType: 'insertText', data: String(value) }));
    element.dispatchEvent(new Evt('change', { bubbles: true, cancelable: true }));

    element.dispatchEvent(new FocusEvt('blur', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new FocusEvt('focusout', { bubbles: true, cancelable: true }));
    if (typeof element.blur === 'function') element.blur();
    return true;
  }

  function dispatchReactClick(element) {
    if (!element) return;
    const docWin = (element.ownerDocument && element.ownerDocument.defaultView) || window;
    const MouseEvt = docWin.MouseEvent || Event;

    if (typeof element.focus === 'function') element.focus();
    element.dispatchEvent(new MouseEvt('mousedown', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new MouseEvt('mouseup', { bubbles: true, cancelable: true }));
    // Invoke native .click() ONCE when available so React's click listener never fires twice in <1ms
    if (typeof element.click === 'function') {
      element.click();
    } else {
      element.dispatchEvent(new MouseEvt('click', { bubbles: true, cancelable: true }));
    }
  }

  function cssEscape(id) {
    if (!id) return '';
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(String(id));
    }
    return String(id).replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
  }

  function findLabelForControl(root, control) {
    if (!root || !control) return null;
    if (control.id) {
      try {
        const byFor = root.querySelector(`label[for="${cssEscape(control.id)}"]`);
        if (byFor) return byFor;
      } catch (_) {}
    }
    return control.closest('label') || null;
  }

  function dispatchReactRadio(radio) {
    if (!radio) return;
    const label = findLabelForControl(radio.ownerDocument || document, radio);
    if (label) dispatchReactClick(label);
    if (!radio.checked) {
      setNativeChecked(radio, true);
      dispatchReactClick(radio);
    }
    radio.dispatchEvent(new Event('input', { bubbles: true }));
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function dispatchReactSelect(select, targetValue) {
    if (!select) return false;
    const target = String(targetValue).toLowerCase().trim();
    let matchedOption = null;

    for (const option of select.options) {
      const optText = (option.textContent || '').toLowerCase().trim();
      const optVal = (option.value || '').toLowerCase().trim();
      if (!optText && !optVal) continue;
      if (optVal === '' && optText.includes('select')) continue;

      if (optText === target || optVal === target || optText.includes(target) || target.includes(optText)) {
        matchedOption = option;
        break;
      }
    }

    // Number matching fallback (e.g. "1" matches "1 year" or "1+")
    if (!matchedOption) {
      const targetNum = target.match(/\d+/)?.[0];
      if (targetNum !== undefined) {
        for (const option of select.options) {
          const optText = (option.textContent || '').toLowerCase().trim();
          const optVal = (option.value || '').toLowerCase().trim();
          const optNum = optText.match(/\d+/)?.[0] || optVal.match(/\d+/)?.[0];
          if (optNum === targetNum) {
            matchedOption = option;
            break;
          }
        }
      }
    }

    if (matchedOption) {
      setNativeValue(select, matchedOption.value);
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    return false;
  }

  function setReactCheckbox(cb, desiredState) {
    if (!cb || cb.checked === desiredState) return false;
    if (typeof cb.click === 'function') {
      cb.click();
    }
    if (cb.checked !== desiredState) {
      setNativeChecked(cb, desiredState);
      cb.dispatchEvent(new Event('input', { bubbles: true }));
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return cb.checked === desiredState;
  }

  function isVisible(el, ignoreOpacity = false) {
    if (!el) return false;
    try {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || (!ignoreOpacity && style.opacity === '0')) return false;
      if (style.display === 'contents') {
        const child = el.querySelector('a, button, div, span, form') || el.firstElementChild;
        return child ? isVisible(child, ignoreOpacity) : true;
      }
      if (el.offsetWidth > 0 || el.offsetHeight > 0) return true;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return true;
      const clientRects = el.getClientRects();
      if (clientRects && clientRects.length > 0 && clientRects[0].width > 0) return true;
    } catch (_) {}
    return false;
  }

  function extractNumericString(val) {
    if (val === undefined || val === null) return '';
    const match = String(val).match(/\d+(?:\.\d+)?/);
    return match ? match[0] : '';
  }

  function expectsNumericValue(input, lowerLabel = '') {
    if (!input) return false;
    if (input.type === 'number' || input.inputMode === 'numeric' || input.inputMode === 'decimal') return true;
    return /\b(years|how many|number of|numeric|whole number|in days|days|months|ctc|salary|lpa|compensation|cgpa|gpa|grade point|marks|percentage|percent|score)\b/i.test(lowerLabel);
  }

  const FormFiller = {
    getModal(documentRef = document) {
      const doc = documentRef || document;

      // 1. Modern LinkedIn SDUI Easy Apply <dialog> screen wrapper (always resolve outer <dialog> so footer Next/Submit buttons are included!)
      const sduiEasyApply = doc.querySelector('[data-sdui-screen*="EasyApply"]');
      if (sduiEasyApply && isVisible(sduiEasyApply, true)) {
        return sduiEasyApply.closest('dialog, [data-testid="dialog"], [role="dialog"], .artdeco-modal') || sduiEasyApply;
      }

      // 2. Classic Easy Apply containers
      const easyApplyModal = doc.querySelector(
        '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], div.jobs-easy-apply-content'
      );
      if (easyApplyModal && isVisible(easyApplyModal, true)) {
        return easyApplyModal.closest('dialog, div.artdeco-modal[role="dialog"], div.artdeco-modal, div[role="dialog"], [role="dialog"]') || easyApplyModal;
      }

      // 3. Any visible native <dialog>, artdeco-modal, or ARIA dialog matching Easy Apply / confirmation / discard content
      const dialogs = Array.from(doc.querySelectorAll(
        'dialog[data-testid="dialog"], dialog, div.artdeco-modal, div[role="dialog"], [role="dialog"]'
      ));
      for (const d of dialogs) {
        if (!isVisible(d, true)) continue;
        const hasEasyApplyContent = d.querySelector(
          '[data-sdui-screen*="EasyApply"], .jobs-easy-apply-content, [data-easy-apply-next-button], .jobs-easy-apply-form-section, .jobs-easy-apply-footer, button[aria-label*="Submit application" i], button[aria-label*="Continue to next step" i], button[data-test-modal-close-btn], button[data-dialog-dismiss]'
        );
        const text = (d.textContent || '').toLowerCase();
        if (
          text.includes('application sent') ||
          text.includes('your application was sent') ||
          text.includes('application was submitted') ||
          text.includes('save this application') ||
          hasEasyApplyContent ||
          text.includes('easy apply') ||
          text.includes('apply to ') ||
          text.includes('contact info') ||
          text.includes('resume') ||
          text.includes('screening questions')
        ) {
          return d;
        }
      }
      return null;
    },

    hasOpenModal(documentRef = document) {
      return Boolean(this.getModal(documentRef));
    },

    getSubmissionErrorToast(documentRef = document) {
      const doc = documentRef || document;
      const errNodes = Array.from(doc.querySelectorAll(
        '.artdeco-toast--error, .artdeco-toast-item--error, [data-test-artdeco-toast-item-type="error"], [role="alert"], [role="status"], .artdeco-inline-feedback--error'
      )).filter(el => isVisible(el, true));
      for (const node of errNodes) {
        const txt = (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
        const lower = txt.toLowerCase();
        if (
          lower.includes("couldn't submit your application") ||
          lower.includes('could not submit your application') ||
          lower.includes('couldn’t submit your application') ||
          lower.includes('unable to submit') ||
          lower.includes('error submitting')
        ) {
          return txt;
        }
      }
      return null;
    },

    checkCaptcha(documentRef = document) {
      const doc = documentRef || document;
      const captchaSelectors = [
        '#recaptcha-element',
        '.captcha-challenge',
        'iframe[title="reCAPTCHA"]',
        '#captcha-container',
        '.challenge-dialog',
        'iframe[src*="captcha"]',
        'iframe[src*="arkoselabs"]'
      ];
      for (const sel of captchaSelectors) {
        const el = doc.querySelector(sel);
        if (el && isVisible(el)) return true;
      }
      return false;
    },

    isApplicationSubmitted(modalEl = null, documentRef = document) {
      const doc = documentRef || document;
      const modal = modalEl || this.getModal(doc);

      // Check for success modal / toast / alert
      const successIndicators = [
        'div[data-test-modal-id="easy-apply-success"]',
        '.artdeco-modal:has(.artdeco-inline-feedback--success)',
        'div.jobs-easy-apply-modal:has([data-test-easy-apply-success])',
        '.artdeco-toast--success'
      ];

      for (const sel of successIndicators) {
        try {
          if (doc.querySelector(sel)) return true;
        } catch (_) {}
      }

      if (modal) {
        const text = (modal.innerText || modal.textContent || '').toLowerCase();
        if (text.includes('application sent') || text.includes('your application was sent') || text.includes('application was submitted') || text.includes('applied on linkedin')) {
          return true;
        }
      }

      const bodyText = (doc.body.innerText || '').toLowerCase();
      if (bodyText.includes('your application was sent to') && !modal) {
        return true;
      }

      return false;
    },

    closeModal(documentRef = document, options = {}) {
      const doc = documentRef || document;
      const modal = this.getModal(doc);
      const isSubmittedScreen = modal ? this.isApplicationSubmitted(modal, doc) : false;

      const clickDiscardIfPresent = () => {
        const confirmBtns = Array.from(doc.querySelectorAll('dialog button, [data-testid="dialog"] button, div.artdeco-modal button, div[role="dialog"] button, [role="dialog"] button, button')).filter(b => isVisible(b, true));
        const discardBtn =
          confirmBtns.find(b => (b.textContent || '').trim().toLowerCase() === 'discard') ||
          doc.querySelector('button[data-control-name="discard_application_confirm_btn"], button[data-test-dialog-primary-btn]');
        if (discardBtn) {
          dispatchReactClick(discardBtn);
          return true;
        }
        return false;
      };

      // 1. If "Save this application? -> Discard" confirmation dialog is already open, click Discard immediately
      if (clickDiscardIfPresent()) return true;

      // 2. Find top-right Cross (X) Dismiss button FIRST across visible dialogs / artdeco modals
      const modalRoot = modal || doc;
      const modalRect = modal ? modal.getBoundingClientRect() : null;
      const crossSelectors = [
        'button[data-dialog-dismiss]',
        'button.artdeco-modal__dismiss',
        'button[data-test-modal-close-btn]',
        'button[aria-label="Dismiss" i]',
        'button[aria-label="Close" i]',
        'button[aria-label*="dismiss" i]',
        'button[aria-label*="close" i]'
      ];
      let crossBtn = null;
      for (const sel of crossSelectors) {
        try {
          const cand = Array.from(modalRoot.querySelectorAll(sel)).find(b => isVisible(b, true));
          if (cand) { crossBtn = cand; break; }
        } catch (_) {}
      }

      // Positional top-right icon-only fallback inside modal header (handles SDUI "×" cross buttons without aria-label)
      if (!crossBtn && modal) {
        const headerBtns = Array.from(modal.querySelectorAll('button')).filter(b => isVisible(b, true));
        crossBtn = headerBtns.find(b => {
          const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
          if (txt && !['x', '×', '✕', 'close', 'dismiss'].includes(txt)) return false;
          if (!modalRect || modalRect.width === 0) return Boolean(b.querySelector('svg'));
          const br = b.getBoundingClientRect();
          return br.width > 0 && br.top <= modalRect.top + 95 && br.right >= modalRect.right - 95;
        }) || null;
      }

      if (crossBtn && !options.preferDone) {
        dispatchReactClick(crossBtn);
        if (!isSubmittedScreen) {
          setTimeout(() => { clickDiscardIfPresent(); }, 400);
          setTimeout(() => { clickDiscardIfPresent(); }, 850);
        }
        return true;
      }

      // 3. Fallback to Done / Not now button (or if crossBtn wasn't found / retry requested Done)
      const allDialogBtns = Array.from(doc.querySelectorAll('dialog button, [data-testid="dialog"] button, div.artdeco-modal button, div[role="dialog"] button, [role="dialog"] button')).filter(b => isVisible(b, true));
      const doneBtn = allDialogBtns.find(b => {
        const t = (b.textContent || '').trim().toLowerCase();
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        return t === 'done' || t === 'not now' || aria.includes('done');
      });
      if (doneBtn) {
        dispatchReactClick(doneBtn);
        return true;
      }

      if (crossBtn) {
        dispatchReactClick(crossBtn);
        if (!isSubmittedScreen) {
          setTimeout(() => { clickDiscardIfPresent(); }, 400);
          setTimeout(() => { clickDiscardIfPresent(); }, 850);
        }
        return true;
      }

      return false;
    },

    uncheckFollowCompany(modalEl) {
      if (!modalEl) return;
      const checkboxes = Array.from(modalEl.querySelectorAll('input[type="checkbox"]'));
      for (const cb of checkboxes) {
        const labelEl = findLabelForControl(modalEl, cb) || cb.closest('div');
        const text = (labelEl ? labelEl.textContent : '').toLowerCase();
        if (text.includes('follow') && cb.checked) {
          setReactCheckbox(cb, false);
          console.log('[FormFiller] Unchecked "Follow company" box.');
        }
      }
    },

    getValidationErrors(modalEl) {
      if (!modalEl) return [];
      const errEls = Array.from(modalEl.querySelectorAll(
        '.artdeco-inline-feedback--error, [data-test-form-element-error-message], .fb-dash-form-element__error-field, [role="alert"]'
      )).filter(el => isVisible(el));
      return errEls.map(el => (el.textContent || '').trim()).filter(Boolean);
    },

    getStepSignature(modalEl) {
      if (!modalEl) return '';
      const heading = Array.from(modalEl.querySelectorAll('h2, h3, legend, .t-16, .jobs-easy-apply-form-section__grouping-title'))
        .slice(0, 6)
        .map(el => (el.textContent || '').trim())
        .filter(Boolean)
        .join('|');
      const progress = modalEl.querySelector('progress')?.value ?? modalEl.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow') ?? '';
      const fieldCount = modalEl.querySelectorAll('input, select, textarea').length;
      const btns = Array.from(modalEl.querySelectorAll('button'))
        .filter(isVisible)
        .map(b => (b.textContent || '').trim())
        .filter(Boolean)
        .join(',');
      return `${progress}::${fieldCount}::${heading}::${btns}`;
    },

    fillCurrentStep(profile, settings = {}) {
      const modal = this.getModal();
      if (!modal) return { filled: 0, unhandledRequired: [] };

      const matcher = window.LinkedInAutoMatcher;
      let filled = 0;
      const unhandledRequired = [];

      // Always uncheck follow company if setting enabled
      if (settings.uncheckFollowCompany !== false) {
        this.uncheckFollowCompany(modal);
      }

      const containers = Array.from(modal.querySelectorAll(
        '.fb-dash-form-element, .jobs-easy-apply-form-element, .artdeco-form-element, fieldset, div[role="radiogroup"], div[data-test-form-element]'
      ));
      const targetContainers = containers.includes(modal) ? containers : [...containers, modal];

      const processedInputs = new Set();

      for (const container of targetContainers) {
        // 1. Radios (group by radio.name or fieldset/radiogroup so multiple radio questions in SDUI [modal] never collapse together)
        const allRadios = Array.from(container.querySelectorAll('input[type="radio"]'));
        if (allRadios.length > 0) {
          const radioGroups = new Map();
          allRadios.forEach((r, idx) => {
            if (processedInputs.has(r)) return;
            const grpAncestor = r.closest('fieldset, [role="radiogroup"]');
            const grpKey = r.name ? `name:${r.name}` : (grpAncestor ? grpAncestor : `idx:${idx}`);
            if (!radioGroups.has(grpKey)) radioGroups.set(grpKey, []);
            radioGroups.get(grpKey).push(r);
          });

          for (const radios of radioGroups.values()) {
            if (radios.length === 0 || radios.some(r => processedInputs.has(r))) continue;
            radios.forEach(r => processedInputs.add(r));
            const groupScope = radios[0].closest('fieldset, [role="radiogroup"], .fb-dash-form-element, .jobs-easy-apply-form-element') || container;
            const anyChecked = radios.some(r => r.checked);
            if (!anyChecked) {
              const legend = matcher ? matcher.extractFieldLabel(groupScope, radios[0]) : '';
              const match = matcher ? matcher.findBestMatch(legend, profile, profile.screening) : null;
              let targetVal = match ? String(match.value).toLowerCase().trim() : null;

              if (targetVal === 'true') targetVal = 'yes';
              if (targetVal === 'false') targetVal = 'no';

              const radioLabels = radios.map(radio =>
                ((findLabelForControl(groupScope, radio)?.textContent) || radio.value || '').trim().toLowerCase()
              );
              const hasBooleanRadios = radioLabels.some(l => l === 'yes' || l.startsWith('yes ')) &&
                                       radioLabels.some(l => l === 'no' || l.startsWith('no '));

              // Translate numeric values (e.g. "1" from screening keyword "experience") when question has Yes/No options
              if (targetVal && hasBooleanRadios && /^\d+(?:\.\d+)?$/.test(targetVal)) {
                targetVal = parseFloat(targetVal) > 0 ? 'yes' : 'no';
              }

              if (!targetVal) {
                const lowerLeg = legend.toLowerCase();
                if (lowerLeg.includes('authorized to work') || lowerLeg.includes('legally authorized') || lowerLeg.includes('legal right')) targetVal = 'yes';
                else if (lowerLeg.includes('sponsorship')) targetVal = 'no';
                else if (lowerLeg.includes('relocate') || lowerLeg.includes('commute')) targetVal = 'yes';
                else if (lowerLeg.includes('background check') || lowerLeg.includes('drug test') || lowerLeg.includes('agreement') || lowerLeg.includes('terms') || lowerLeg.includes('consent')) targetVal = 'yes';
                else if (lowerLeg.includes('serving notice') || lowerLeg.includes('notice period')) targetVal = 'yes';
                else if (lowerLeg.includes('degree') || lowerLeg.includes('bachelor') || lowerLeg.includes('graduation')) targetVal = 'yes';
                else if (lowerLeg.includes('experience') || lowerLeg.includes('proficient') || lowerLeg.includes('comfortable') || lowerLeg.includes('familiar')) targetVal = 'yes';
              }

              if (targetVal) {
                let bestRadio = null;
                let maxScore = -1;
                radios.forEach((radio, idx) => {
                  const rLabel = radioLabels[idx];
                  const score = matcher ? matcher.calculateSimilarity(rLabel, targetVal) : (rLabel.includes(targetVal) ? 1 : 0);
                  if (score > maxScore) {
                    maxScore = score;
                    bestRadio = radio;
                  }
                });

                if (bestRadio && maxScore >= 0.35) {
                  dispatchReactRadio(bestRadio);
                  filled++;
                } else {
                  unhandledRequired.push({ type: 'radio', label: legend, element: groupScope });
                }
              } else {
                const isResumePicker = !radioLabels.some(l => l === 'yes' || l === 'no') &&
                  (/\bresume\b/i.test(`${legend} ${groupScope.textContent || ''} ${modal.textContent || ''}`) ||
                   radioLabels.every(l => l === '' || /\.(?:pdf|docx?|rtf)$/i.test(l)));
                if (isResumePicker && radios[0]) {
                  dispatchReactRadio(radios[0]);
                  filled++;
                } else {
                  unhandledRequired.push({ type: 'radio', label: legend, element: groupScope });
                }
              }
            }
          }
        }

        // 2. Selects
        const selects = Array.from(container.querySelectorAll('select'));
        for (const select of selects) {
          if (!processedInputs.has(select)) {
            processedInputs.add(select);
            if (!select.value || select.value === '') {
              const label = matcher ? matcher.extractFieldLabel(container, select) : '';
              const match = matcher ? matcher.findBestMatch(label, profile, profile.screening) : null;
              let targetVal = match && match.value !== undefined ? String(match.value) : null;

              const optTexts = Array.from(select.options).map(o => (o.textContent || '').trim().toLowerCase());
              const hasBooleanOptions = optTexts.some(t => t === 'yes') && optTexts.some(t => t === 'no');
              if (targetVal && hasBooleanOptions && /^\d+(?:\.\d+)?$/.test(targetVal.trim())) {
                targetVal = parseFloat(targetVal) > 0 ? 'Yes' : 'No';
              }

              if (!targetVal) {
                const lowerLabel = label.toLowerCase();
                if (lowerLabel.includes('authorized') || lowerLabel.includes('eligible') || lowerLabel.includes('commute') || lowerLabel.includes('relocate') || lowerLabel.includes('degree') || (hasBooleanOptions && lowerLabel.includes('experience'))) {
                  targetVal = 'Yes';
                } else if (lowerLabel.includes('sponsorship')) {
                  targetVal = 'No';
                } else if (lowerLabel.includes('proficiency') || lowerLabel.includes('level')) {
                  targetVal = profile.work?.defaultProficiency || 'Intermediate';
                } else if (lowerLabel.includes('years') || lowerLabel.includes('experience')) {
                  targetVal = profile.work?.currentRole?.yearsExperience || '1';
                }
              }

              if (targetVal) {
                const ok = dispatchReactSelect(select, targetVal);
                if (ok) filled++;
                else if (select.required || select.getAttribute('aria-required') === 'true') {
                  unhandledRequired.push({ type: 'select', label, element: select });
                }
              } else if (select.required || select.getAttribute('aria-required') === 'true') {
                unhandledRequired.push({ type: 'select', label, element: select });
              }
            }
          }
        }

        // 3. Text, number, tel, email, url, or default typeless React <input>s and textareas
        const rawInputs = Array.from(container.querySelectorAll('input, textarea'));
        const nonTextTypes = new Set(['hidden', 'radio', 'checkbox', 'file', 'submit', 'button', 'reset', 'image', 'search']);
        const inputs = rawInputs.filter(el => el.tagName === 'TEXTAREA' || !nonTextTypes.has((el.type || 'text').toLowerCase()));
        for (const input of inputs) {
          if (!processedInputs.has(input)) {
            processedInputs.add(input);
            if (!input.value || input.value.trim() === '') {
              const label = matcher ? matcher.extractFieldLabel(container, input) : '';
              const lowerLabel = label.toLowerCase();
              const needsNumber = expectsNumericValue(input, lowerLabel);
              const match = matcher ? matcher.findBestMatch(label, profile, profile.screening) : null;
              let valToFill = (match && match.value !== undefined && match.value !== null) ? String(match.value) : null;

              if (valToFill !== null && needsNumber) {
                const numericVal = extractNumericString(valToFill);
                if (numericVal !== '') {
                  valToFill = numericVal;
                } else {
                  valToFill = null;
                }
              }

              if (valToFill !== null && valToFill !== '') {
                dispatchReactInput(input, valToFill);
                filled++;
              } else {
                // Smart fallbacks for common unmapped questions
                let fallbackVal = null;
                if (lowerLabel.includes('years of experience') || lowerLabel.includes('how many years') || lowerLabel.includes('total experience') || lowerLabel.includes('relevant experience')) {
                  fallbackVal = extractNumericString(profile.work?.currentRole?.yearsExperience) || '1';
                } else if (lowerLabel.includes('cgpa') || lowerLabel.includes('gpa') || lowerLabel.includes('grade point')) {
                  fallbackVal = profile.education?.cgpa || profile.education?.gpa || '8.0';
                } else if (lowerLabel.includes('percentage') || lowerLabel.includes('marks')) {
                  fallbackVal = profile.education?.percentage || '80';
                } else if (lowerLabel.includes('notice period') || lowerLabel.includes('how soon') || lowerLabel.includes('availability') || lowerLabel.includes('how many days')) {
                  const np = profile.work?.targetRole?.noticePeriod || '15';
                  fallbackVal = needsNumber ? (extractNumericString(np) || '15') : np;
                } else if (lowerLabel.includes('expected salary') || lowerLabel.includes('expected ctc')) {
                  fallbackVal = extractNumericString(profile.work?.targetRole?.expectedSalary) || '450000';
                } else if (lowerLabel.includes('current salary') || lowerLabel.includes('current ctc')) {
                  fallbackVal = extractNumericString(profile.work?.currentRole?.currentSalary) || '350000';
                } else if (lowerLabel.includes('city') || lowerLabel.includes('location')) {
                  fallbackVal = profile.personal?.city || 'Bengaluru';
                } else if (lowerLabel.includes('linkedin')) {
                  fallbackVal = profile.personal?.linkedin || '';
                } else if (lowerLabel.includes('website') || lowerLabel.includes('github') || lowerLabel.includes('portfolio')) {
                  fallbackVal = profile.personal?.github || '';
                } else if (needsNumber) {
                  fallbackVal = extractNumericString(profile.work?.currentRole?.yearsExperience) || '1';
                }

                if (fallbackVal !== null && fallbackVal !== '') {
                  dispatchReactInput(input, fallbackVal);
                  filled++;
                } else {
                  const isReq = input.required || input.hasAttribute('required') || input.getAttribute('aria-required') === 'true';
                  if (isReq) {
                    unhandledRequired.push({ type: 'input', label, element: input });
                  }
                }
              }
            }
          }
        }

        // 4. Required checkboxes (consent, agreement, acknowledgements — never "Follow company")
        const checkboxes = Array.from(container.querySelectorAll('input[type="checkbox"]'));
        for (const cb of checkboxes) {
          if (!processedInputs.has(cb)) {
            processedInputs.add(cb);
            const labelText = (findLabelForControl(container, cb)?.textContent || '').trim().toLowerCase();
            if (labelText.includes('follow')) continue;
            const isReq = cb.required || cb.hasAttribute('required') || cb.getAttribute('aria-required') === 'true' ||
              labelText.includes('agree') || labelText.includes('acknowledge') || labelText.includes('consent') || labelText.includes('terms');
            if (isReq && !cb.checked) {
              if (setReactCheckbox(cb, true)) {
                filled++;
              }
            }
          }
        }
      }

      return { filled, unhandledRequired };
    },

    findActionButtons(modalEl) {
      if (!modalEl) return { btnNext: null, btnReview: null, btnSubmit: null };
      const isActionBtnVisible = (b) => b && isVisible(b) && !b.disabled;

      let btnNext = modalEl.querySelector('button[data-easy-apply-next-button], button[aria-label*="Continue to next step" i], button[aria-label*="Next" i], #btn-next');
      let btnReview = modalEl.querySelector('button[aria-label*="Review your application" i], button[aria-label*="Review" i], #btn-review');
      let btnSubmit = modalEl.querySelector('button[aria-label*="Submit application" i], #btn-submit');

      if (btnNext && !isActionBtnVisible(btnNext)) btnNext = null;
      if (btnReview && !isActionBtnVisible(btnReview)) btnReview = null;
      if (btnSubmit && !isActionBtnVisible(btnSubmit)) btnSubmit = null;

      if (btnNext || btnReview || btnSubmit) {
        return { btnNext, btnReview, btnSubmit };
      }

      const allButtons = Array.from(modalEl.querySelectorAll('button')).filter(isActionBtnVisible);
      for (const btn of allButtons) {
        const text = `${btn.innerText || btn.textContent || ''} ${btn.getAttribute('aria-label') || ''}`.toLowerCase().trim();
        if (text.includes('back') || text.includes('previous') || text.includes('cancel') || text.includes('dismiss') || text.includes('discard') || text.includes('close')) continue;

        if (!btnSubmit && (text.includes('submit application') || text === 'submit')) {
          btnSubmit = btn;
        } else if (!btnReview && (text.includes('review your application') || text === 'review')) {
          btnReview = btn;
        } else if (!btnNext && (text.includes('next') || text.includes('continue') || text.includes('proceed'))) {
          btnNext = btn;
        }
      }

      return { btnNext, btnReview, btnSubmit };
    },

    async advanceOrSubmit(modalEl, settings = {}) {
      const modal = modalEl || this.getModal();
      if (!modal) return { action: 'none' };

      const { btnNext, btnReview, btnSubmit } = this.findActionButtons(modal);

      if (btnSubmit) {
        if (settings.autoSubmit === false) {
          return { action: 'review_pause' };
        }
        dispatchReactClick(btnSubmit);
        return { action: 'submitted' };
      }

      if (btnReview) {
        dispatchReactClick(btnReview);
        return { action: 'advanced' };
      }

      if (btnNext) {
        dispatchReactClick(btnNext);
        return { action: 'advanced' };
      }

      return { action: 'none' };
    }
  };

  window.LinkedInAutoFormFiller = FormFiller;
})();
