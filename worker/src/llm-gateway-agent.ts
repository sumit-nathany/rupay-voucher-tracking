import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Page, Frame, Locator, BrowserContext } from 'playwright';
import { humanClick, humanType, humanDelay, humanHesitate } from './human-interaction';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CACHE_FILE = path.resolve(__dirname, '../.learned-selectors.json');

const GEMINI_VISION_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.7-flash',
  'gemini-3.8-flash',
] as const;

/** Module-level negative cache for Gemini models that returned HTTP 404. */
const unavailableGeminiModels = new Set<string>();
/** Cap non-404 Gemini fallback retries (429/500/503/timeout) per call to avoid long cascades. */
const MAX_NON_404_MODEL_RETRIES = 3;

export interface CandidateElement {
  frameIndex: number;
  frameUrl: string;
  tag: string;
  type?: string;
  id?: string;
  name?: string;
  placeholder?: string;
  text?: string;
  ariaLabel?: string;
  selector: string;
  boundingBox?: { x: number; y: number; width: number; height: number } | null;
}

export interface LearnedSelectorStore {
  [domain: string]: {
    [action: string]: string;
  };
}
export function resolvePage(target: Page | Frame): Page {
  return 'page' in target ? (target as Frame).page() : (target as Page);
}

export function getAllTargets(target: Page | Frame): (Page | Frame)[] {
  const page = resolvePage(target);
  return [page, ...page.frames()];
}

/**
 * Checks if the current page or any frame is displaying an OTP / 3DS verification screen.
 */
export async function isOtpScreenPresent(target: Page | Frame): Promise<boolean> {
  const page = resolvePage(target);
  const targets = getAllTargets(page);
  for (const t of targets) {
    try {
      const hasOtpPrompt = await t.evaluate(() => {
        const text = (document.body?.innerText || '').toLowerCase();
        const inputs = Array.from(document.querySelectorAll('input'));
        const hasOtpText =
          text.includes('enter otp') ||
          text.includes('one time password') ||
          text.includes('resend otp') ||
          text.includes('3d secure') ||
          text.includes('3ds') ||
          text.includes('bank verification') ||
          text.includes('authenticate transaction');
        const hasOtpInput = inputs.some((inp) => {
          const p = (inp.placeholder || '').toLowerCase();
          const n = (inp.name || '').toLowerCase();
          const id = (inp.id || '').toLowerCase();
          const ac = (inp.getAttribute('autocomplete') || '').toLowerCase();
          const cls = (inp.className || '').toLowerCase();
          const title = (inp.getAttribute('title') || '').toLowerCase();
          return (
            p.includes('otp') ||
            n.includes('otp') ||
            id.includes('otp') ||
            ac.includes('one-time-code') ||
            cls.includes('otp') ||
            title.includes('otp') ||
            id === 'txtotppassword' ||
            id === 'txtpin' ||
            id === 'txtotp' ||
            id === 'otpbox'
          );
        });
        return hasOtpText && (hasOtpInput || text.includes('enter otp to complete payment'));
      }).catch(() => false);
      if (hasOtpPrompt) return true;
    } catch {}
  }
  return false;
}

/**
 * Checks for contact details prompts (e.g. Razorpay Standard Checkout asking for mobile number)
 * and fills them to advance to the card entry screen. Never dismisses!
 * Never executes if the screen is an OTP screen!
 */
export async function handleContactDetailsIfPresent(
  target: Page | Frame,
  options?: { phoneNumber?: string | null; email?: string | null },
): Promise<boolean> {
  const page = resolvePage(target);

  // If already on an OTP screen, never treat it as contact details!
  if (await isOtpScreenPresent(page)) {
    return false;
  }

  const phone = options?.phoneNumber?.replace(/^\+91/, '').replace(/\D/g, '') || '';
  const email = options?.email || '';

  for (let attempt = 0; attempt < 3; attempt++) {
    const targets = getAllTargets(target);
    for (const t of targets) {
      try {
        const phoneInput = t
          .locator(
            'input[placeholder*="mobile" i], input[placeholder*="phone" i], input[name="contact"], #contact, input#phone, input[name="phone"], input[type="tel"]:not([placeholder*="card" i]):not([name*="card" i]):not([autocomplete*="cc" i])',
          )
          .first();
        if (await phoneInput.isVisible({ timeout: 400 }).catch(() => false)) {
          const isCardOrOtpField = await phoneInput.evaluate((el: HTMLInputElement) => {
            const str = (el.name + ' ' + el.id + ' ' + el.placeholder + ' ' + (el.getAttribute('autocomplete') || '')).toLowerCase();
            return str.includes('card') || str.includes('cno') || str.includes('cc-') || str.includes('cvv') || str.includes('exp') || str.includes('otp') || str.includes('passcode');
          }).catch(() => false);
          if (isCardOrOtpField) continue;

          const currentVal = await phoneInput.inputValue().catch(() => '');
          if (phone && phone.length >= 10 && currentVal.replace(/\D/g, '') !== phone) {
            console.log(`[gateway] Setting mobile number to account registered mobile (${phone})...`);
            await phoneInput.click().catch(() => {});
            await humanType(phoneInput, phone, { clearFirst: true, minCharDelayMs: 30, maxCharDelayMs: 70 });
            await page.waitForTimeout(400);
          } else if (currentVal) {
            console.log(`[gateway] Mobile number already populated (${currentVal}). Proceeding...`);
          }

          const emailInput = t
            .locator('input[type="email"], input[placeholder*="email" i], input[name="email"]')
            .first();
          if (await emailInput.isVisible({ timeout: 400 }).catch(() => false)) {
            const currentEmail = await emailInput.inputValue().catch(() => '');
            if (!currentEmail || !currentEmail.includes('@')) {
              console.log(`[gateway] Filling email address (${email})...`);
              await emailInput.fill(email);
              await page.waitForTimeout(400);
            }
          }

          const continueBtn = t
            .locator(
              ':is(button, [role="button"], a):has-text("Continue"), :is(button, [role="button"], a):has-text("Proceed")',
            )
            .first();
          if (await continueBtn.isVisible({ timeout: 800 }).catch(() => false)) {
            console.log('[gateway] Clicking Continue on contact details modal (never dismissing)...');
            await humanClick(continueBtn, { hesitateBeforeMs: 400, pauseAfterMs: 1500 });
            await page.waitForTimeout(1500);
            return true;
          }
        }
      } catch {}
    }
    await page.waitForTimeout(300);
  }
  return false;
}

let cachedSelectorStore: LearnedSelectorStore | null = null;

/**
 * Loads cached learned selectors from disk (cached in memory per process).
 */
export function loadLearnedSelectors(): LearnedSelectorStore {
  if (cachedSelectorStore) return cachedSelectorStore;
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const data = fs.readFileSync(CACHE_FILE, 'utf-8');
      cachedSelectorStore = JSON.parse(data) as LearnedSelectorStore;
      return cachedSelectorStore;
    }
  } catch (err) {
    console.warn('[llm-agent] Could not read selector cache:', err);
  }
  cachedSelectorStore = {};
  return cachedSelectorStore;
}

/**
 * Saves a learned working selector to disk for future runs.
 */
export function saveLearnedSelector(domain: string, action: string, selector: string): void {
  try {
    const store = loadLearnedSelectors();
    if (!store[domain]) {
      store[domain] = {};
    }
    if (store[domain][action] === selector) return;
    store[domain][action] = selector;
    cachedSelectorStore = store;
    store[domain][action] = selector;
    fs.writeFileSync(CACHE_FILE, JSON.stringify(store, null, 2), 'utf-8');
    console.log(`[llm-agent] 🧠 Learned and cached selector for "${domain}" -> "${action}": ${selector}`);
  } catch (err) {
    console.warn('[llm-agent] Could not save selector cache:', err);
  }
}

/**
 * Extracts the hostname domain from a URL.
 */
export function getDomain(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname;
  } catch {
    return 'unknown_domain';
  }
}

/**
 * Scans a Page or Frame for candidate interactive elements based on the intended action.
 */
export async function scanCandidates(
  page: Page,
  actionType: 'cvv' | 'pay_button' | 'otp_input' | 'otp_submit' | 'advance_payment',
): Promise<CandidateElement[]> {
  const frames = [page, ...page.frames()];
  const allCandidates: CandidateElement[] = [];

  for (let frameIndex = 0; frameIndex < frames.length; frameIndex++) {
    const target = frames[frameIndex];
    const frameUrl = 'url' in target ? target.url() : page.url();

    try {
      const candidates = await target.evaluate(`
        (function(type) {
          function isVisible(el) {
            var style = window.getComputedStyle(el);
            return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
          }

          var results = [];

          if (type === 'cvv') {
            var inputs = Array.from(document.querySelectorAll('input'));
            for (var i = 0; i < inputs.length; i++) {
              var el = inputs[i];
              if (!isVisible(el)) continue;
              var inputType = el.getAttribute('type') || 'text';
              var name = el.getAttribute('name') || '';
              var id = el.getAttribute('id') || '';
              var placeholder = el.getAttribute('placeholder') || '';
              var maxLen = el.getAttribute('maxlength') || '';
              var labelText = el.closest('label') ? (el.closest('label').textContent || '') : '';

              var isCvvCandidate =
                /cvv|cvc|security|code|verification/i.test(name) ||
                /cvv|cvc|security|code/i.test(id) ||
                /cvv|cvc/i.test(placeholder) ||
                /cvv|cvc/i.test(labelText) ||
                (maxLen === '3' || maxLen === '4') ||
                (inputType === 'password' && (maxLen === '3' || maxLen === '4' || placeholder.length <= 4));

              if (isCvvCandidate) {
                var sel = '';
                if (id) sel = '#' + id;
                else if (name) sel = 'input[name="' + name + '"]';
                else if (placeholder) sel = 'input[placeholder="' + placeholder + '"]';
                else sel = 'input[type="password"]';

                results.push({
                  tag: 'INPUT',
                  type: inputType,
                  id: id,
                  name: name,
                  placeholder: placeholder,
                  text: labelText.trim(),
                  selector: sel,
                });
              }
            }
          } else if (type === 'pay_button') {
            var clickables = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"], a.btn'));
            for (var j = 0; j < clickables.length; j++) {
              var el = clickables[j];
              if (!isVisible(el)) continue;
              var text = (el.textContent || el.value || '').trim();
              var id = el.getAttribute('id') || '';
              var isPay =
                /pay|proceed|continue|submit|make\\s*payment|₹|inr/i.test(text) ||
                /pay|proceed|submit/i.test(id) ||
                /pay/i.test(el.className);

              if (isPay) {
                var sel = '';
                if (id) sel = '#' + id;
                else if (text) sel = el.tagName.toLowerCase() + ':has-text("' + text.slice(0, 20) + '")';
                else sel = el.tagName.toLowerCase();

                results.push({
                  tag: el.tagName,
                  id: id,
                  text: text,
                  selector: sel,
                });
              }
            }
          } else if (type === 'otp_input') {
            var inputs = Array.from(document.querySelectorAll('input'));
            for (var k = 0; k < inputs.length; k++) {
              var el = inputs[k];
              if (!isVisible(el)) continue;
              var inputType = el.getAttribute('type') || 'text';
              var name = el.getAttribute('name') || '';
              var id = el.getAttribute('id') || '';
              var placeholder = el.getAttribute('placeholder') || '';
              var autocomplete = el.getAttribute('autocomplete') || '';

              var isOtp =
                /otp|passcode|code|pin|one\\s*time/i.test(name) ||
                /otp|passcode|code|pin/i.test(id) ||
                /otp|passcode|code|pin/i.test(placeholder) ||
                autocomplete.includes('one-time-code') ||
                inputType === 'password';

              if (isOtp) {
                var sel = '';
                if (id) sel = '#' + id;
                else if (name) sel = 'input[name="' + name + '"]';
                else if (placeholder) sel = 'input[placeholder="' + placeholder + '"]';
                else sel = 'input[type="' + inputType + '"]';

                results.push({
                  tag: 'INPUT',
                  type: inputType,
                  id: id,
                  name: name,
                  placeholder: placeholder,
                  selector: sel,
                });
              }
            }
          } else if (type === 'otp_submit') {
            var buttons = Array.from(document.querySelectorAll('button, input[type="submit"], a.btn'));
            for (var m = 0; m < buttons.length; m++) {
              var el = buttons[m];
              if (!isVisible(el)) continue;
              var text = (el.textContent || el.value || '').trim();
              var id = el.getAttribute('id') || '';

              var isSubmit =
                /submit|verify|confirm|proceed|pay|continue/i.test(text) ||
                /submit|verify|confirm/i.test(id);

              if (isSubmit) {
                var sel = '';
                if (id) sel = '#' + id;
                else if (text) sel = el.tagName.toLowerCase() + ':has-text("' + text.slice(0, 20) + '")';
                else sel = el.tagName.toLowerCase();

                results.push({
                  tag: el.tagName,
                  id: id,
                  text: text,
                  selector: sel,
                });
              }
            }
          } else if (type === 'advance_payment') {
            var clickables = Array.from(
              document.querySelectorAll(
                'button, [role="button"], input[type="submit"], input[type="button"], a, [data-dismiss], [aria-label*="close" i], [aria-label*="dismiss" i], .close, .btn-close, [onclick], [tabindex="0"], [data-testid*="offer" i], [class*="offer" i], [class*="card" i]'
              )
            );
            for (var idx = 0; idx < clickables.length; idx++) {
              var el = clickables[idx];
              if (!isVisible(el)) continue;
              var text = (el.textContent || el.value || '').trim().replace(/\\s+/g, ' ');
              var id = el.getAttribute('id') || '';
              var ariaLabel = el.getAttribute('aria-label') || '';
              var title = el.getAttribute('title') || '';
              var candAttr = 'cand-' + idx;
              el.setAttribute('data-llm-cand-id', candAttr);

              var rect = el.getBoundingClientRect();
              results.push({
                tag: el.tagName,
                id: id,
                text: text.slice(0, 80),
                ariaLabel: (ariaLabel || title).slice(0, 80),
                selector: '[data-llm-cand-id="' + candAttr + '"]',
                boundingBox: {
                  x: Math.round(rect.x),
                  y: Math.round(rect.y),
                  width: Math.round(rect.width),
                  height: Math.round(rect.height),
                },
              });
            }
          }

          return results;
        })('${actionType}')
      `) as any;

      for (const c of candidates) {
        allCandidates.push({
          ...c,
          frameIndex,
          frameUrl,
        });
      }
    } catch (err) {
      console.warn(`[llm-agent] Warning evaluating frame #${frameIndex}:`, err);
    }
  }

  console.log(`[llm-agent] Scanned ${allCandidates.length} candidate elements across ${frames.length} frames.`);
  return allCandidates;
}

/**
 * Calls Gemini Vision API to identify target element index from screenshot and candidates list.
 */
export async function consultGeminiVision(
  screenshotBase64: string,
  candidates: CandidateElement[],
  taskDescription: string,
  apiKey: string,
): Promise<{ candidateIndex: number; action: string; reasoning: string } | null> {
  let non404Attempts = 0;
  for (const model of GEMINI_VISION_MODELS) {
    if (unavailableGeminiModels.has(model)) continue;
    if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
    try {
      console.log(`[llm-agent] Consulting Gemini Vision (${model}) for task: "${taskDescription}"...`);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

      const simplifiedCandidates = candidates.map((c, i) => ({
        index: i,
        tag: c.tag,
        type: c.type,
        id: c.id,
        name: c.name,
        placeholder: c.placeholder,
        text: c.text,
        frameUrl: c.frameUrl,
      }));

      const prompt = `You are an automated web agent helper inspecting a live payment gateway or 3DS authentication screen.
Task: ${taskDescription}

Candidate interactive elements extracted from DOM:
${JSON.stringify(simplifiedCandidates, null, 2)}

Look at the screenshot and find which candidate element index is the exact target to perform this task.
Respond ONLY with a valid JSON object matching this schema:
{
  "found": true | false,
  "candidateIndex": number,
  "action": "click" | "fill",
  "reasoning": "brief explanation"
}`;

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                {
                  inline_data: {
                    mime_type: 'image/jpeg',
                    data: screenshotBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            response_mime_type: 'application/json',
          },
        }),
      });

      if (!res.ok) {
        if (res.status === 404) {
          unavailableGeminiModels.add(model);
        } else {
          non404Attempts++;
        }
        console.warn(`[llm-agent] Gemini model ${model} responded with ${res.status}: ${res.statusText}`);
        if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
        continue;
      }

      const json = (await res.json()) as any;
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) {
        const parsed = JSON.parse(text);
        if (parsed.found && typeof parsed.candidateIndex === 'number' && parsed.candidateIndex < candidates.length) {
          console.log(`[llm-agent] 🎯 Gemini identified candidate #${parsed.candidateIndex}: ${parsed.reasoning}`);
          return parsed;
        }
      }
    } catch (err) {
      non404Attempts++;
      console.warn(`[llm-agent] Gemini vision evaluation error with ${model}:`, err);
      if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
    }
  }

  return null;
}

/**
 * Resolves and enters CVV into the payment gateway using learned cache, heuristic candidates, or Gemini vision.
 */
export async function resolveAndFillCvv(
  page: Page,
  cvv: string,
): Promise<boolean> {
  const domain = getDomain(page.url());
  const store = loadLearnedSelectors();
  const cachedSel = store[domain]?.['saved_card_cvv'] || store[domain]?.['cvv'];

  // 1. Try cached selector first
  if (cachedSel) {
    console.log(`[llm-agent] Trying cached CVV selector: "${cachedSel}" on ${domain}...`);
    for (const frame of [page, ...page.frames()]) {
      try {
        const loc = frame.locator(cachedSel).first();
        if (await loc.isVisible({ timeout: 1000 })) {
          await humanHesitate(300, 600);
          await humanType(loc, cvv, { minCharDelayMs: 90, maxCharDelayMs: 180 });
          console.log(`[llm-agent] ✓ CVV filled successfully using cached selector!`);
          return true;
        }
      } catch {}
    }
  }

  // 2. Scan DOM candidates across all frames
  console.log(`[llm-agent] Scanning DOM for CVV input candidates...`);
  const candidates = await scanCandidates(page, 'cvv');

  // If there's an obvious candidate with id or name containing cvv
  const directMatch = candidates.find(
    (c) => /cvv|cvc/i.test(c.id || '') || /cvv|cvc/i.test(c.name || '') || /cvv|cvc/i.test(c.placeholder || ''),
  );

  if (directMatch) {
    const targetFrame = [page, ...page.frames()][directMatch.frameIndex] || page;
    const loc = targetFrame.locator(directMatch.selector).first();
    if (await loc.isVisible({ timeout: 1000 })) {
      await humanHesitate(400, 700);
      await humanType(loc, cvv, { minCharDelayMs: 90, maxCharDelayMs: 180 });
      saveLearnedSelector(domain, 'saved_card_cvv', directMatch.selector);
      return true;
    }
  }

  // 3. Fallback to Gemini Vision if API key is present
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (apiKey && candidates.length > 0) {
    const screenshotBuf = await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css', timeout: 5000 });
    const geminiDecision = await consultGeminiVision(
      screenshotBuf.toString('base64'),
      candidates,
      'Find the CVV or Security Code input field for the card',
      apiKey,
    );

    if (geminiDecision) {
      const best = candidates[geminiDecision.candidateIndex];
      const targetFrame = [page, ...page.frames()][best.frameIndex] || page;
      const loc = targetFrame.locator(best.selector).first();
      if (await loc.isVisible({ timeout: 1500 })) {
        await humanHesitate(400, 700);
        await humanType(loc, cvv, { minCharDelayMs: 90, maxCharDelayMs: 180 });
        saveLearnedSelector(domain, 'saved_card_cvv', best.selector);
        return true;
      }
    }
  }

  return false;
}

/**
 * Resolves and clicks the primary Pay / Proceed button using learned cache, candidates, or Gemini vision.
 */
export async function resolveAndClickPay(
  page: Page,
): Promise<boolean> {
  const domain = getDomain(page.url());
  const store = loadLearnedSelectors();
  const cachedSel = store[domain]?.['pay_button'];

  // 1. Try cached selector
  if (cachedSel) {
    console.log(`[llm-agent] Trying cached Pay button selector: "${cachedSel}" on ${domain}...`);
    for (const frame of [page, ...page.frames()]) {
      try {
        const loc = frame.locator(cachedSel).first();
        if (await loc.isVisible({ timeout: 1000 })) {
          await humanClick(loc, { hesitateBeforeMs: 400, pauseAfterMs: 1500 });
          console.log(`[llm-agent] ✓ Clicked Pay button using cached selector!`);
          return true;
        }
      } catch {}
    }
  }

  // 2. Scan DOM candidates
  console.log(`[llm-agent] Scanning DOM for Pay button candidates...`);
  const candidates = await scanCandidates(page, 'pay_button');

  // Look for strong match (e.g., Pay ₹1 or Pay button)
  const strongMatch = candidates.find(
    (c) => /pay\s*₹|pay\s*1|make\s*payment|proceed/i.test(c.text || '') || /btn-pay|btn_pay/i.test(c.id || ''),
  );

  if (strongMatch) {
    const targetFrame = [page, ...page.frames()][strongMatch.frameIndex] || page;
    const loc = targetFrame.locator(strongMatch.selector).first();
    if (await loc.isVisible({ timeout: 1000 })) {
      await humanClick(loc, { hesitateBeforeMs: 400, pauseAfterMs: 1500 });
      saveLearnedSelector(domain, 'pay_button', strongMatch.selector);
      return true;
    }
  }

  // 3. Fallback to Gemini Vision if available
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (apiKey && candidates.length > 0) {
    const screenshotBuf = await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css', timeout: 5000 });
    const geminiDecision = await consultGeminiVision(
      screenshotBuf.toString('base64'),
      candidates,
      'Find the primary button to submit payment or proceed (e.g. Pay, Make Payment, Proceed)',
      apiKey,
    );

    if (geminiDecision) {
      const best = candidates[geminiDecision.candidateIndex];
      const targetFrame = [page, ...page.frames()][best.frameIndex] || page;
      const loc = targetFrame.locator(best.selector).first();
      if (await loc.isVisible({ timeout: 1500 })) {
        await humanClick(loc, { hesitateBeforeMs: 400, pauseAfterMs: 1500 });
        saveLearnedSelector(domain, 'pay_button', best.selector);
        return true;
      }
    }
  }

  return false;
}

/**
 * Resolves OTP input on bank ACS page using learned cache, candidate scan, or Gemini vision.
 */
export async function resolveOtpInput(
  page: Page,
): Promise<{ target: Page | Frame; locator: Locator } | null> {
  const domain = getDomain(page.url());
  const store = loadLearnedSelectors();
  const cachedSel = store[domain]?.['otp_input'];

  // 1. Try cached selector
  if (cachedSel) {
    for (const frame of [page, ...page.frames()]) {
      try {
        const loc = frame.locator(cachedSel).first();
        if (await loc.isVisible({ timeout: 1000 })) {
          console.log(`[llm-agent] ✓ Located OTP input via cached selector: "${cachedSel}"`);
          return { target: frame, locator: loc };
        }
      } catch {}
    }
  }

  // 2. Scan DOM candidates
  const candidates = await scanCandidates(page, 'otp_input');
  const directMatch = candidates.find(
    (c) => /otp|passcode|code|pin/i.test(c.id || '') || /otp|passcode|code|pin/i.test(c.name || ''),
  );

  if (directMatch) {
    const targetFrame = [page, ...page.frames()][directMatch.frameIndex] || page;
    const loc = targetFrame.locator(directMatch.selector).first();
    if (await loc.isVisible({ timeout: 1000 })) {
      saveLearnedSelector(domain, 'otp_input', directMatch.selector);
      return { target: targetFrame, locator: loc };
    }
  }

  // 3. Fallback to Gemini Vision if available
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (apiKey && candidates.length > 0) {
    const screenshotBuf = await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css', timeout: 5000 });
    const geminiDecision = await consultGeminiVision(
      screenshotBuf.toString('base64'),
      candidates,
      'Find the bank 3DS OTP input field where the 6-digit or 4-digit SMS OTP should be typed',
      apiKey,
    );

    if (geminiDecision) {
      const best = candidates[geminiDecision.candidateIndex];
      const targetFrame = [page, ...page.frames()][best.frameIndex] || page;
      const loc = targetFrame.locator(best.selector).first();
      if (await loc.isVisible({ timeout: 1500 })) {
        saveLearnedSelector(domain, 'otp_input', best.selector);
        return { target: targetFrame, locator: loc };
      }
    }
  }

  return null;
}

export interface GatewayScreenAnalysis {
  state: 'TOKENIZATION_MODAL' | 'BANK_OTP_SCREEN' | 'CARD_INPUT_SCREEN' | 'PROCESSING_OR_LOADING' | 'ORDER_SUCCESS' | 'CARD_INPUT_ERROR' | 'OFFERS_POPUP' | 'UNKNOWN';
  description: string;
  action: 'click_secure_and_pay' | 'click_opt_out' | 'dismiss_popup' | 'wait_for_otp' | 'none';
  targetButtonText?: string;
}

/**
 * Uses Gemini Vision to analyze the current payment screen state.
 */
export async function analyzeGatewayScreenWithLLM(
  screenshotBase64: string,
  apiKey: string,
): Promise<GatewayScreenAnalysis | null> {
  let non404Attempts = 0;
  for (const model of GEMINI_VISION_MODELS) {
    if (unavailableGeminiModels.has(model)) continue;
    if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const prompt = `You are an expert payment gateway analyzer helping an automated checkout agent in India.
Analyze this screenshot of the current payment checkout screen.

Classify the screen into one of these states:
1. "BANK_OTP_SCREEN": An authentic 3D-Secure / Bank OTP verification page is visible (explicitly asking for SMS OTP / 3DS passcode, bank logo like PNB/SBI/HDFC/Axis/ICICI/PayU/Razorpay/Wibmo, OTP input box, submit/verify button). The page indicates that the bank is asking for OTP to authorize the transaction.
2. "CARD_INPUT_SCREEN": The user or gateway is on the card details entry screen (entering card number, expiry, CVV, or choosing a saved debit/credit card). This is NOT an OTP screen.
3. "TOKENIZATION_MODAL": An RBI card tokenization modal/popup is visible (e.g., "Secure your card with Rupay", "Secure & Pay", "Opt out for now", "Save this card as per RBI guidelines").
4. "OFFERS_POPUP": An offer modal or promotions overlay is displayed (e.g. "Save more with payment offers", discounts popup, skip/continue prompt).
5. "PROCESSING_OR_LOADING": A loading spinner, processing animation, "Please wait while we redirect you to your bank", or waiting for bank response.
6. "ORDER_SUCCESS": Order confirmed / success page / transaction reference displayed.
7. "CARD_INPUT_ERROR": An error banner or validation error on the card form (e.g. invalid CVV, expired card, declined).
8. "UNKNOWN": Any other screen.

Respond in valid JSON only with this schema:
{
  "state": "BANK_OTP_SCREEN" | "CARD_INPUT_SCREEN" | "TOKENIZATION_MODAL" | "OFFERS_POPUP" | "PROCESSING_OR_LOADING" | "ORDER_SUCCESS" | "CARD_INPUT_ERROR" | "UNKNOWN",
  "description": "brief 1-sentence description of what is on screen",
  "action": "click_secure_and_pay" | "click_opt_out" | "dismiss_popup" | "wait_for_otp" | "none",
  "targetButtonText": "text of the button to click (e.g. 'Secure & Pay', 'Opt out for now', 'Continue without offer', 'Skip', or close button)"
}`;

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: 'image/jpeg',
                    data: screenshotBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            response_mime_type: 'application/json',
          },
        }),
      });

      if (!res.ok) {
        if (res.status === 404) {
          unavailableGeminiModels.add(model);
        } else {
          non404Attempts++;
        }
        if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
        continue;
      }

      const json = (await res.json()) as any;
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) {
        const parsed = JSON.parse(text) as GatewayScreenAnalysis;
        return parsed;
      }
    } catch {
      non404Attempts++;
      if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
      // try next model
    }
  }

  return null;
}

export interface LlmAdvancePaymentResult {
  handled: boolean;
  reachedOtp: boolean;
  reachedSuccess: boolean;
  description: string;
}

/**
 * Autonomous LLM Vision Agent:
 * Whenever the automation is stuck or navigating an unknown pre/post payment screen:
 * Takes a screenshot, extracts all clickable candidate elements across frames, and asks Gemini Vision:
 * "Which element should be clicked to move forward in completing the payment?"
 */
export async function askLlmToAdvancePayment(
  page: Page,
  apiKey: string,
  options?: { phoneNumber?: string | null; email?: string | null },
): Promise<LlmAdvancePaymentResult> {
  const screenshotBuf = await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css', timeout: 5000 }).catch(() => null);
  if (!screenshotBuf) {
    return { handled: false, reachedOtp: false, reachedSuccess: false, description: 'Screenshot capture failed' };
  }
  if (process.env.DEBUG_SCREENSHOTS === 'true') {
    try {
      fs.writeFileSync(path.resolve(process.cwd(), 'payment-screen-current.png'), screenshotBuf);
    } catch {}
  }

  const candidates = await scanCandidates(page, 'advance_payment');
  const simplifiedCandidates = candidates.slice(0, 100).map((c, i) => ({
    index: i,
    tag: c.tag,
    id: c.id || undefined,
    text: c.text?.slice(0, 60) || undefined,
    ariaLabel: c.ariaLabel || undefined,
  }));

  const prompt = `You are an automated browser payment agent completing a ₹1 RuPay card checkout.
Look at the attached screenshot of the current payment screen.

We extracted these candidate clickable elements from the page and child iframes:
${JSON.stringify(simplifiedCandidates, null, 2)}

Your task: Determine what state the screen is in and which element to interact with to MOVE FORWARD toward completing payment.

Rules:
1. If this screen is the Bank 3D-Secure OTP verification page (asking for SMS OTP / 3DS passcode, bank logo like PNB/SBI/HDFC/PayU/Wibmo):
   Set "screenType": "BANK_OTP_SCREEN", "action": "otp_ready".
2. If this screen is Order Confirmed / Success / Booking Confirmed:
   Set "screenType": "ORDER_SUCCESS", "action": "order_confirmed".
3. If this screen is asking for Contact details (e.g. mobile number, phone number, email, or "Enter mobile number to continue"):
   DO NOT dismiss or close the modal! Select the "Continue", "Proceed", or phone input button/field to enter phone number and continue.
4. If an offer limit error occurs (e.g. "You have exceeded the limit to use this offer", "Payment could not be completed"), or if an offer popup/Available Offers section is visible with an applied offer:
   The promo offer limit has been exceeded! We MUST pay WITHOUT the offer.
   Look closely at the screen:
   a. If there is a "Continue without offer", "Pay without offer", or "Remove offer" button/link: click it!
   b. If there is an offer error modal with a button, click the button that dismisses or allows proceeding.
   c. CRITICAL: On the card form, look under "Available Offers" (e.g. "RuPay Select Program" with a green checkmark/selected state). You MUST click that offer card/checkbox/remove button to DESELECT / REMOVE the applied offer so that the price becomes standard and we can proceed without the offer!
   d. DO NOT just keep clicking "Continue" while the invalid offer is still selected, because Razorpay will reject it with the same 400 error!
   Set "screenType": "MODAL_OR_FORM", "action": "click_element", "targetIndex": <number>.
5. If this screen is the Card Details or Payment Gateway form (or review screen) with a "Continue", "Pay ₹1", "Pay ₹2", "Pay Now", "Make Payment", or "Pay" button:
   Select the "Continue" or "Pay" button candidate index to submit payment.
   NEVER click the close/X/cancel button on the card or payment dialog! Always choose "Continue" or "Pay".
   Set "screenType": "MODAL_OR_FORM", "action": "click_element", "targetIndex": <number>.
6. If this screen is an RBI Tokenization modal ("Secure your card with Rupay" / "Secure & Pay" / "Opt out"):
   Select the candidate index for "Secure & Pay" or "Opt out for now".
   Set "screenType": "MODAL_OR_FORM", "action": "click_element", "targetIndex": <number>.
7. If this is a loading spinner or processing screen:
   Set "screenType": "PROCESSING", "action": "wait".

Respond ONLY in valid JSON matching this schema:
{
  "screenType": "BANK_OTP_SCREEN" | "ORDER_SUCCESS" | "MODAL_OR_FORM" | "PROCESSING" | "UNKNOWN",
  "description": "brief 1-sentence description of what is on screen",
  "action": "click_element" | "wait" | "otp_ready" | "order_confirmed",
  "targetIndex": number,
  "reasoning": "why clicking this element moves the payment forward"
}`;

  let non404Attempts = 0;
  for (const model of GEMINI_VISION_MODELS) {
    if (unavailableGeminiModels.has(model)) continue;
    if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
    try {
      console.log(`[llm-agent] 🧠 Consulting Gemini Vision (${model}) to advance payment...`);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                {
                  inline_data: {
                    mime_type: 'image/jpeg',
                    data: screenshotBuf.toString('base64'),
                  },
                },
              ],
            },
          ],
          generationConfig: {
            response_mime_type: 'application/json',
          },
        }),
      });

      if (!res.ok) {
        if (res.status === 404) {
          unavailableGeminiModels.add(model);
        } else {
          non404Attempts++;
        }
        if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
        continue;
      }

      const json = (await res.json()) as any;
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) continue;

      const parsed = JSON.parse(text);
      console.log(`[llm-agent] Visual Analysis: [${parsed.screenType}] - "${parsed.description}"`);

      if (parsed.screenType === 'BANK_OTP_SCREEN' || parsed.action === 'otp_ready') {
        return { handled: true, reachedOtp: true, reachedSuccess: false, description: parsed.description };
      }

      if (parsed.screenType === 'ORDER_SUCCESS' || parsed.action === 'order_confirmed') {
        return { handled: true, reachedOtp: false, reachedSuccess: true, description: parsed.description };
      }

      if (parsed.action === 'click_element' && typeof parsed.targetIndex === 'number' && parsed.targetIndex >= 0 && parsed.targetIndex < candidates.length) {
        const target = candidates[parsed.targetIndex];
        if (!target) {
          console.warn(`[llm-agent] Candidate #${parsed.targetIndex} not found in array (length: ${candidates.length}).`);
          return { handled: false, reachedOtp: false, reachedSuccess: false, description: parsed.description };
        }

        // Guard: Never click a close/dismiss button if a contact details modal or phone input is present!
        const isDismissTarget =
          /close|dismiss|✕|×/i.test(target.text || '') ||
          /close|dismiss/i.test(target.ariaLabel || '') ||
          /close|dismiss/i.test(target.selector);
        const hasPhoneInput = await page.evaluate(() => {
          return Array.from(document.querySelectorAll('input')).some((inp) => {
            const p = (inp.placeholder || '').toLowerCase();
            const n = (inp.name || '').toLowerCase();
            const t = (inp.type || '').toLowerCase();
            return t === 'tel' || p.includes('mobile') || p.includes('phone') || n.includes('contact');
          });
        }).catch(() => false);

        if (isDismissTarget && hasPhoneInput) {
          console.warn('[llm-agent] 🛑 Blocked attempt to dismiss Contact Details modal! Filling phone number and clicking Continue instead.');
          await handleContactDetailsIfPresent(page, { phoneNumber: options?.phoneNumber, email: options?.email });
          return { handled: true, reachedOtp: false, reachedSuccess: false, description: 'Handled contact popup instead of dismissing' };
        }

        const targetFrame = [page, ...page.frames()][target.frameIndex] || page;
        const loc = targetFrame.locator(target.selector).first();
        console.log(`[llm-agent] 🎯 LLM chose element #${parsed.targetIndex} ("${target.text || target.ariaLabel || target.selector}"): ${parsed.reasoning}`);
        
        let clicked = false;
        try {
          if (await loc.isVisible({ timeout: 1500 })) {
            await humanClick(loc, { hesitateBeforeMs: 400, pauseAfterMs: 2000 });
            clicked = true;
          }
        } catch (clickErr) {
          console.warn(`[llm-agent] Locator click warning:`, clickErr);
        }

        if (!clicked && target.boundingBox) {
          try {
            const centerX = target.boundingBox.x + target.boundingBox.width / 2;
            const centerY = target.boundingBox.y + target.boundingBox.height / 2;
            console.log(`[llm-agent] Clicking element #${parsed.targetIndex} via mouse coordinates (${centerX}, ${centerY})...`);
            await page.mouse.click(centerX, centerY);
            clicked = true;
          } catch {}
        }

        return { handled: true, reachedOtp: false, reachedSuccess: false, description: parsed.description };
      }

      if (parsed.action === 'wait') {
        return { handled: true, reachedOtp: false, reachedSuccess: false, description: parsed.description };
      }
    } catch (err) {
      non404Attempts++;
      console.warn(`[llm-agent] Error during Gemini Vision advancement (${model}):`, err);
      if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
    }
  }

  return { handled: false, reachedOtp: false, reachedSuccess: false, description: 'LLM did not identify action' };
}

export function getGeminiApiKey(): string | null {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  if (process.env.GOOGLE_API_KEY) return process.env.GOOGLE_API_KEY;
  try {
    for (const p of [
      path.resolve(__dirname, '../../web/.env.local'),
      path.resolve(__dirname, '../../web/.env.prod'),
      path.resolve(__dirname, '../.env.local'),
      path.resolve(__dirname, '../.env'),
    ]) {
      if (fs.existsSync(p)) {
        const text = fs.readFileSync(p, 'utf-8');
        const match = text.match(/GEMINI_API_KEY="?([^"\n\r]+)"?/);
        if (match && match[1]) {
          process.env.GEMINI_API_KEY = match[1];
          return match[1];
        }
      }
    }
  } catch {}
  return null;
}

export interface PageStateResolution {
  classification:
    | 'BLOCKED_ERROR'
    | 'COOLDOWN_LIMIT'
    | 'ACTION_NEEDED'
    | 'BANK_OTP_SCREEN'
    | 'ORDER_CONFIRMED'
    | 'LOGIN_OR_CAPTCHA'
    | 'UNKNOWN';
  explanation: string;
  isCardExhausted?: boolean;
  cooldownMinutes?: number;
  bookingRef?: string;
  recommendedAction?: {
    targetIndex?: number;
    clickText?: string;
    selector?: string;
    actionDescription?: string;
    targetCandidate?: CandidateElement;
  };
}

/**
 * Universal Autonomous Page State Analyzer.
 * Takes the complete text of the web page across all frames, all visible error/alert notices,
 * interactive candidates, and low-res compressed screenshot, and asks Gemini to determine what is on screen
 * and how the automation should proceed.
 */
export async function analyzeCurrentPageWithLLM(
  page: Page,
  context: {
    stepName: string;
    goal: string;
    cardName?: string;
    targetOffer?: string;
    provider?: string;
    accountLabel?: string;
  },
): Promise<PageStateResolution> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    console.warn('[autonomous-agent] No GEMINI_API_KEY configured for page analysis.');
    return { classification: 'UNKNOWN', explanation: 'No GEMINI_API_KEY available' };
  }

  // 1. Capture complete visible page text across main page and all frames
  const pageText = await page.evaluate(() => {
    let text = document.body ? document.body.innerText : '';
    const iframes = Array.from(document.querySelectorAll('iframe'));
    for (const f of iframes) {
      try {
        if (f.contentDocument?.body) {
          text += '\n--- IFRAME ---\n' + f.contentDocument.body.innerText;
        }
      } catch {}
    }
    return text.trim();
  }).catch(() => '');

  // 2. Capture visible alerts, errors, notices
  const alerts = await page.evaluate(() => {
    const elements = Array.from(
      document.querySelectorAll(
        '.alert, .error, .text-danger, .error-message, [class*="error"], [class*="alert"], [role="alert"], .modal-body, .toast, .notice, .swal2-html-container',
      ),
    );
    return elements.map((el) => el.textContent?.trim()).filter(Boolean).slice(0, 10);
  }).catch(() => []);

  // 3. Scan interactive clickable elements
  const candidates = await scanCandidates(page, 'advance_payment').catch(() => []);
  const simplifiedCandidates = candidates.slice(0, 80).map((c, i) => ({
    index: i,
    tag: c.tag,
    id: c.id || undefined,
    text: c.text?.slice(0, 80) || undefined,
    ariaLabel: c.ariaLabel || undefined,
    placeholder: c.placeholder || undefined,
  }));

  // 4. Capture fast low-resolution JPEG screenshot to prevent timeouts and payload bloat
  const screenshotBuf = await page
    .screenshot({ type: 'jpeg', quality: 50, scale: 'css', timeout: 5000 })
    .catch(() => null);

  const prompt = `You are an expert autonomous web automation agent overseeing a RuPay card benefits redemption.

Current Context:
- Step: ${context.stepName}
- Goal: ${context.goal}
- Card: ${context.cardName || 'RuPay Card'}
- Target Offer: ${context.targetOffer || 'Voucher'}
- Provider: ${context.provider || ''}
- URL: ${page.url()}
- Title: ${await page.title().catch(() => '')}

Visible Page Text:
"""
${pageText.slice(0, 6000)}
"""

Visible Alerts / Errors:
${JSON.stringify(alerts, null, 2)}

Candidate Interactive Elements:
${JSON.stringify(simplifiedCandidates)}

Look at the screenshot and page text carefully. The automation is currently uncertain or stuck. Determine:
1. "classification":
   - "BLOCKED_ERROR": The page shows an error, eligibility rejection, redemption limit, or card exhaustion (e.g. "Maximum uses exhausted on this card number", "Card not eligible", "Declined", "Offer not available", "Transaction Failed").
   - "COOLDOWN_LIMIT": A rate limit or transaction cooldown is active (e.g. "wait 20 minutes before initiating another one").
   - "ACTION_NEEDED": The page has an actionable button/modal/field to click or fill to move forward (e.g. "Continue to Payment", "Redeem", "Proceed", "Opt out", "I Agree").
   - "BANK_OTP_SCREEN": Genuine 3D-Secure bank OTP entry screen.
   - "ORDER_CONFIRMED": The booking/order has succeeded (extract booking/order reference).
   - "LOGIN_OR_CAPTCHA": The page is asking for login credentials or captcha.
   - "UNKNOWN": Page state cannot be determined.

2. "explanation": Clear 1-2 sentence human explanation of exactly what is on the screen and why.
3. "isCardExhausted": true if the card has already used/exhausted this offer or reached its limit.
4. "cooldownMinutes": number of minutes if a temporary cooldown is active (e.g. 20).
5. "bookingRef": string if order is confirmed.
6. "recommendedAction": If ACTION_NEEDED:
   - "targetIndex": candidate element index to click (or -1 if none).
   - "clickText": text of element to click.
   - "actionDescription": why this action moves the flow forward.

Respond strictly in valid JSON matching this schema:
{
  "classification": "BLOCKED_ERROR" | "COOLDOWN_LIMIT" | "ACTION_NEEDED" | "BANK_OTP_SCREEN" | "ORDER_CONFIRMED" | "LOGIN_OR_CAPTCHA" | "UNKNOWN",
  "explanation": string,
  "isCardExhausted": boolean,
  "cooldownMinutes": number | null,
  "bookingRef": string | null,
  "recommendedAction": {
    "targetIndex": number,
    "clickText": string,
    "actionDescription": string
  } | null
}`;

  let non404Attempts = 0;
  for (const model of GEMINI_VISION_MODELS) {
    if (unavailableGeminiModels.has(model)) continue;
    if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
    try {
      console.log(`[autonomous-agent] 🧠 Consulting Gemini Vision (${model}) for page state analysis at ${context.stepName}...`);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const parts: any[] = [{ text: prompt }];
      if (screenshotBuf) {
        parts.push({
          inline_data: {
            mime_type: 'image/jpeg',
            data: screenshotBuf.toString('base64'),
          },
        });
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { response_mime_type: 'application/json' },
        }),
      });

      if (!res.ok) {
        if (res.status === 404) {
          unavailableGeminiModels.add(model);
        } else {
          non404Attempts++;
        }
        if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
        continue;
      }

      const json = (await res.json()) as any;
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) continue;

      const parsed = JSON.parse(text) as PageStateResolution;
      console.log(`[autonomous-agent] 🧠 Gemini Verdict: [${parsed.classification}] - ${parsed.explanation}`);

      if (
        parsed.recommendedAction?.targetIndex !== undefined &&
        parsed.recommendedAction.targetIndex >= 0 &&
        parsed.recommendedAction.targetIndex < candidates.length
      ) {
        const c = candidates[parsed.recommendedAction.targetIndex];
        parsed.recommendedAction.selector = c?.selector;
        parsed.recommendedAction.targetCandidate = c;
      }

      return parsed;
    } catch (err) {
      non404Attempts++;
      console.warn(`[autonomous-agent] Gemini model ${model} error:`, err);
      if (non404Attempts >= MAX_NON_404_MODEL_RETRIES) break;
    }
  }

  return { classification: 'UNKNOWN', explanation: 'All Gemini models failed or timed out' };
}

export interface TrajectoryStep {
  step: number;
  timestamp: string;
  url: string;
  title: string;
  isPopup: boolean;
  screenDescription: string;
  classification: string;
  actionTaken?: {
    description: string;
    selector?: string;
    tag?: string;
    text?: string;
    frameUrl?: string;
  };
  outcome: string;
  screenshotFile?: string;
}

export interface PostPaymentTransitionResult {
  reachedOtp: boolean;
  reachedSuccess: boolean;
  reason?: string;
  cardExhausted?: boolean;
  activeOtpPage?: Page;
  trajectory?: TrajectoryStep[];
}

function logTrajectoryStep(s: TrajectoryStep): void {
  console.log(`\n[trajectory] ════════════════ STEP ${s.step} ════════════════`);
  console.log(`[trajectory] URL: ${s.url} ${s.isPopup ? '(POPUP WINDOW)' : '(MAIN PAGE)'}`);
  console.log(`[trajectory] State: [${s.classification}] ${s.screenDescription}`);
  if (s.actionTaken) {
    console.log(`[trajectory] Action: Clicked "${s.actionTaken.text || s.actionTaken.description}" (frame: ${s.actionTaken.frameUrl || 'page'})`);
  }
  console.log(`[trajectory] Outcome: ${s.outcome}`);
  console.log(`[trajectory] ════════════════════════════════════════\n`);
}

function saveTrajectoryToDisk(trajectory: TrajectoryStep[], instanceId?: string): void {
  if (process.env.DEBUG_SCREENSHOTS !== 'true') return;
  try {
    const filename = `/tmp/gateway-flow-trajectory-${instanceId || Date.now()}.json`;
    fs.writeFileSync(filename, JSON.stringify(trajectory, null, 2));
    console.log(`[trajectory] 💾 Saved full trajectory trace (${trajectory.length} steps) to ${filename}`);
  } catch (err) {
    console.warn('[trajectory] Could not save trajectory to disk:', err);
  }
}

/**
 * Step-by-step visual exploration and trajectory recording engine.
 * Takes low-res JPEG screenshots at every step, asks Gemini Vision for the exact button
 * to advance toward the Bank 3D-Secure OTP screen, executes the click inside the proper frame/page,
 * records the complete flow trajectory to logs and disk, and hands off the active OTP page.
 */
export async function handlePostPaymentTransition(
  initialPage: Page,
  options?: {
    context?: BrowserContext;
    popupTracker?: { page: Page | null };
    maxWaitSec?: number;
    apiKey?: string;
    phoneNumber?: string | null;
    email?: string | null;
    instanceId?: string;
  },
): Promise<PostPaymentTransitionResult> {
  const maxWaitSec = options?.maxWaitSec ?? 60;
  const trajectory: TrajectoryStep[] = [];
  let activePage: Page = initialPage;
  let consecutiveNoActionSteps = 0;
  const instanceId = options?.instanceId || `run_${Date.now()}`;

  console.log(`\n[trajectory] 🎬 Starting Visual Step-by-Step Gateway Navigation (Attempt ID: ${instanceId})...`);

  const maxSteps = Math.min(20, Math.ceil(maxWaitSec / 3));

  for (let step = 1; step <= maxSteps; step++) {
    // 1. Popup / Multi-tab detection
    const popup = options?.popupTracker?.page || options?.context?.pages().find((p) => p !== initialPage && !p.isClosed());
    if (popup) {
      if (popup.url() === 'about:blank') {
        console.log(`[trajectory] ⏳ Step ${step}: Popup detected at about:blank; awaiting navigation...`);
        await popup.waitForURL((u) => u.href !== 'about:blank', { timeout: 8000 }).catch(() => {});
      }
      if (popup.url() !== 'about:blank' && activePage !== popup) {
        console.log(`[trajectory] 🔀 Step ${step}: Switching active vision lens to popup tab: ${popup.url()}`);
        activePage = popup;
      }
    }

    const currUrl = activePage.url();
    const currTitle = await activePage.title().catch(() => '');

    // 2. Fast check: Bank 3D-Secure OTP screen is already reached!
    const activeHasOtp = await isOtpScreenPresent(activePage);
    const initialHasOtp = activePage !== initialPage ? await isOtpScreenPresent(initialPage) : false;
    if (activeHasOtp || initialHasOtp) {
      const otpPage = activeHasOtp ? activePage : initialPage;
      const stepRecord: TrajectoryStep = {
        step,
        timestamp: new Date().toISOString(),
        url: otpPage.url(),
        title: await otpPage.title().catch(() => ''),
        isPopup: otpPage !== initialPage,
        screenDescription: 'Bank 3D-Secure OTP screen detected via DOM indicators',
        classification: 'BANK_OTP_SCREEN',
        outcome: 'OTP input detected; handing off to user OTP challenge prompt',
      };
      trajectory.push(stepRecord);
      logTrajectoryStep(stepRecord);
      saveTrajectoryToDisk(trajectory, instanceId);
      return { reachedOtp: true, reachedSuccess: false, activeOtpPage: otpPage, trajectory };
    }

    // 3. Fast check: Order confirmation already reached
    if (currUrl.includes('success') || currUrl.includes('confirm') || currUrl.includes('booking') || currUrl.includes('truztee.com/#/myaccount')) {
      const pageText = await activePage.evaluate(() => document.body.innerText).catch(() => '');
      if (/(?:booking|reference|order|transaction)\s*(?:id|no|#)?\s*[:\-]?\s*([A-Za-z0-9\-_]{6,30})/i.test(pageText)) {
        const stepRecord: TrajectoryStep = {
          step,
          timestamp: new Date().toISOString(),
          url: currUrl,
          title: currTitle,
          isPopup: activePage !== initialPage,
          screenDescription: 'Order confirmation with booking reference detected',
          classification: 'ORDER_CONFIRMED',
          outcome: 'Order confirmed successfully',
        };
        trajectory.push(stepRecord);
        logTrajectoryStep(stepRecord);
        saveTrajectoryToDisk(trajectory, instanceId);
        return { reachedOtp: false, reachedSuccess: true, activeOtpPage: activePage, trajectory };
      }
    }

    // 4. Fast check: Card redemption limit or offer exhaustion on gateway
    const exhaustedError = await activePage.evaluate(() => {
      const texts = Array.from(document.querySelectorAll('div, p, span, .error, .text-danger, [class*="error"], [class*="alert"]'));
      for (const el of texts) {
        const t = (el.textContent || '').trim().toLowerCase();
        if (
          t.includes('maximum uses exhausted') ||
          t.includes('uses exhausted on this card') ||
          t.includes('exhausted on this card') ||
          t.includes('offer already availed') ||
          t.includes('limit exceeded on this card')
        ) {
          return el.textContent?.trim() || 'Maximum uses exhausted on this card number';
        }
      }
      return null;
    }).catch(() => null);

    if (exhaustedError) {
      console.warn(`[gateway] ❌ Card redemption limit reached: "${exhaustedError}".`);
      const stepRecord: TrajectoryStep = {
        step,
        timestamp: new Date().toISOString(),
        url: currUrl,
        title: currTitle,
        isPopup: activePage !== initialPage,
        screenDescription: `Card redemption limit exhausted: ${exhaustedError}`,
        classification: 'BLOCKED_ERROR',
        outcome: 'Aborting attempt due to card limit exhaustion',
      };
      trajectory.push(stepRecord);
      logTrajectoryStep(stepRecord);
      saveTrajectoryToDisk(trajectory, instanceId);
      return { reachedOtp: false, reachedSuccess: false, cardExhausted: true, reason: exhaustedError, activeOtpPage: activePage, trajectory };
    }

    // 5. Fast check: Contact details popup (mobile number / email)
    const contactHandled = await handleContactDetailsIfPresent(activePage, {
      phoneNumber: options?.phoneNumber,
      email: options?.email,
    });
    if (contactHandled) {
      const stepRecord: TrajectoryStep = {
        step,
        timestamp: new Date().toISOString(),
        url: currUrl,
        title: currTitle,
        isPopup: activePage !== initialPage,
        screenDescription: 'Gateway contact details input (mobile number / email)',
        classification: 'ACTION_NEEDED',
        actionTaken: {
          description: 'Populated contact phone and clicked Continue',
        },
        outcome: 'Contact details submitted',
      };
      trajectory.push(stepRecord);
      logTrajectoryStep(stepRecord);
      await activePage.waitForTimeout(1500);
      continue;
    }

    // 5.5 Fast deterministic check: RBI Tokenization Modal (before calling Gemini Vision)
    let tokenModalHandled = false;
    let tokenModalButtonText = '';
    for (const t of [activePage, ...activePage.frames()]) {
      const secureAndPayBtn = t.locator(':is(button, [role="button"], a):has-text("Secure & Pay")').first();
      const optOutBtn = t.locator(':is(button, [role="button"], a):has-text("Opt out for now")').first();

      if (await secureAndPayBtn.isVisible().catch(() => false)) {
        console.log('[trajectory] 🛡️ Fast-path: Clicking "Secure & Pay" on Tokenization Modal');
        await humanClick(secureAndPayBtn, { hesitateBeforeMs: 300, pauseAfterMs: 1500 });
        tokenModalHandled = true;
        tokenModalButtonText = 'Secure & Pay';
        break;
      } else if (await optOutBtn.isVisible().catch(() => false)) {
        console.log('[trajectory] 🛡️ Fast-path: Clicking "Opt out for now" on Tokenization Modal');
        await humanClick(optOutBtn, { hesitateBeforeMs: 300, pauseAfterMs: 1500 });
        tokenModalHandled = true;
        tokenModalButtonText = 'Opt out for now';
        break;
      }
    }
    if (tokenModalHandled) {
      const stepRecord: TrajectoryStep = {
        step,
        timestamp: new Date().toISOString(),
        url: currUrl,
        title: currTitle,
        isPopup: activePage !== initialPage,
        screenDescription: 'RBI Tokenization modal',
        classification: 'ACTION_NEEDED',
        actionTaken: {
          description: `Clicked "${tokenModalButtonText}" on Tokenization Modal`,
        },
        outcome: 'Tokenization modal handled deterministically',
      };
      trajectory.push(stepRecord);
      logTrajectoryStep(stepRecord);
      continue;
    }

    // 6. Visual Step-by-Step Navigation with Gemini Vision
    const resolution = await analyzeCurrentPageWithLLM(activePage, {
      stepName: `Gateway Navigation Step ${step}`,
      goal: 'Advance to Bank 3D-Secure OTP screen or confirm order',
      accountLabel: options?.email ?? undefined,
    });

    const stepRecord: TrajectoryStep = {
      step,
      timestamp: new Date().toISOString(),
      url: activePage.url(),
      title: await activePage.title().catch(() => ''),
      isPopup: activePage !== initialPage,
      screenDescription: resolution.explanation,
      classification: resolution.classification,
      outcome: '',
    };

    if (resolution.classification === 'BANK_OTP_SCREEN') {
      stepRecord.outcome = 'Bank 3D-Secure OTP screen confirmed by Gemini Vision';
      trajectory.push(stepRecord);
      logTrajectoryStep(stepRecord);
      saveTrajectoryToDisk(trajectory, instanceId);
      return { reachedOtp: true, reachedSuccess: false, activeOtpPage: activePage, trajectory };
    }

    if (resolution.classification === 'ORDER_CONFIRMED') {
      stepRecord.outcome = `Order confirmed: ${resolution.bookingRef || 'Success'}`;
      trajectory.push(stepRecord);
      logTrajectoryStep(stepRecord);
      saveTrajectoryToDisk(trajectory, instanceId);
      return { reachedOtp: false, reachedSuccess: true, activeOtpPage: activePage, trajectory };
    }

    if (resolution.classification === 'COOLDOWN_LIMIT') {
      stepRecord.outcome = `Cooldown active: ${resolution.explanation}`;
      trajectory.push(stepRecord);
      logTrajectoryStep(stepRecord);
      saveTrajectoryToDisk(trajectory, instanceId);
      return { reachedOtp: false, reachedSuccess: false, cardExhausted: false, reason: resolution.explanation, activeOtpPage: activePage, trajectory };
    }

    if (resolution.classification === 'BLOCKED_ERROR') {
      // Guard: If we are on the initial parent page, but a popup is open, check the popup first before failing!
      const activePopup = options?.context?.pages().find((p) => p !== initialPage && !p.isClosed());
      if (activePage === initialPage && activePopup) {
        console.warn(`[trajectory] ⚠️ Parent page indicates error, but popup tab ${activePopup.url()} is active. Switching to popup instead of aborting.`);
        activePage = activePopup;
        continue;
      }

      stepRecord.outcome = `Blocked error: ${resolution.explanation}`;
      trajectory.push(stepRecord);
      logTrajectoryStep(stepRecord);
      saveTrajectoryToDisk(trajectory, instanceId);
      return {
        reachedOtp: false,
        reachedSuccess: false,
        cardExhausted: resolution.isCardExhausted,
        reason: resolution.explanation,
        activeOtpPage: activePage,
        trajectory,
      };
    }

    if (resolution.classification === 'ACTION_NEEDED' && resolution.recommendedAction?.targetCandidate) {
      consecutiveNoActionSteps = 0;
      const candidate = resolution.recommendedAction.targetCandidate;
      const targetFrame = [activePage, ...activePage.frames()][candidate.frameIndex] || activePage;
      const loc = targetFrame.locator(candidate.selector).first();
      const actionDesc = resolution.recommendedAction.actionDescription || candidate.text || candidate.selector;

      stepRecord.actionTaken = {
        description: actionDesc,
        selector: candidate.selector,
        tag: candidate.tag,
        text: candidate.text,
        frameUrl: candidate.frameUrl,
      };

      console.log(`[trajectory] 👉 Step ${step} Decision: Clicking "${actionDesc}" in frame "${candidate.frameUrl}" (tag: <${candidate.tag}>, text: "${candidate.text || ''}")`);

      try {
        await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
        await humanHesitate(activePage, 200, 500);

        // Dispatches DOM click directly on the element within its frame AND Playwright click
        // This avoids missing the element and prevents clicking on parent page backdrop!
        await loc.evaluate((el: HTMLElement) => el.click()).catch(() => loc.click({ timeout: 3000 }));
        stepRecord.outcome = `Clicked "${actionDesc}" successfully`;
      } catch (clickErr) {
        console.warn(`[trajectory] Warning clicking element "${actionDesc}":`, clickErr);
        stepRecord.outcome = `Click failed: ${clickErr instanceof Error ? clickErr.message : String(clickErr)}`;
      }

      trajectory.push(stepRecord);
      logTrajectoryStep(stepRecord);

      await activePage.waitForTimeout(2000);

      // Check if this click opened a popup window
      if (options?.context) {
        const pages = options.context.pages();
        const newPopup = pages.find((p) => p !== initialPage && !p.isClosed());
        if (newPopup) {
          console.log(`[trajectory] 🚀 Click triggered new popup tab: ${newPopup.url()}`);
          if (newPopup.url() === 'about:blank') {
            await newPopup.waitForURL((u) => u.href !== 'about:blank', { timeout: 8000 }).catch(() => {});
          }
          activePage = newPopup;
        }
      }
      continue;
    }

    consecutiveNoActionSteps++;
    stepRecord.outcome = 'Waiting for transition';
    trajectory.push(stepRecord);
    logTrajectoryStep(stepRecord);
    if (consecutiveNoActionSteps >= 3) {
      saveTrajectoryToDisk(trajectory, instanceId);
      console.log(`[trajectory] 🛑 Stuck loop detected: ${consecutiveNoActionSteps} consecutive steps with no actionable element.`);
      return {
        reachedOtp: false,
        reachedSuccess: false,
        reason: `Stuck waiting for transition with no actionable element detected (${consecutiveNoActionSteps} consecutive steps): ${resolution.explanation}`,
        activeOtpPage: activePage,
        trajectory,
      };
    }
    if (step < maxSteps) {
      await activePage.waitForTimeout(1500);
    }
  }

  saveTrajectoryToDisk(trajectory, instanceId);
  console.log('[trajectory] ⌛ Step limit reached waiting for Bank OTP screen.');
  return {
    reachedOtp: false,
    reachedSuccess: false,
    reason: 'Bank OTP screen was not detected within step limit',
    activeOtpPage: activePage,
    trajectory,
  };
}

/**
 * Validates with Gemini Vision whether the active page is currently displaying
 * an authentic Bank 3D-Secure OTP verification prompt.
 */
export async function verifyBankOtpScreenWithLLM(
  page: Page,
  options?: { maxWaitSec?: number; apiKey?: string },
): Promise<boolean> {
  const maxWaitSec = options?.maxWaitSec ?? 15;
  const apiKey = options?.apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;

  if (!apiKey) {
    console.warn('[gateway-llm] No GEMINI_API_KEY available for visual OTP verification.');
    return false;
  }

  const deadline = Date.now() + maxWaitSec * 1000;
  while (Date.now() < deadline) {
    try {
      const screenshotBuf = await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css', timeout: 5000 });
      const analysis = await analyzeGatewayScreenWithLLM(screenshotBuf.toString('base64'), apiKey);
      if (analysis?.state === 'BANK_OTP_SCREEN') {
        console.log(`[gateway-llm] ✓ LLM Vision verified authentic Bank OTP screen: "${analysis.description}"`);
        return true;
      }
      console.log(`[gateway-llm] Screen verification status: [${analysis?.state ?? 'UNKNOWN'}] - ${analysis?.description ?? 'N/A'}`);
    } catch (err) {
      console.warn('[gateway-llm] Visual check error:', err);
    }
    await page.waitForTimeout(2500);
  }

  return false;
}
