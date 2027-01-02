import readline from 'readline';
import type { Page, Frame, Locator } from 'playwright';
import { eq } from 'drizzle-orm';
import type { PaymentDetails } from '../../web/src/lib/card-payment-details';
import * as schema from '../../web/src/db/schema';
import { getWhatsAppClient } from '../../web/src/lib/whatsapp-client';
import { getTelegramClient } from '../../web/src/lib/telegram-client';
import { humanClick, humanType, humanDelay, humanHesitate } from './human-interaction';
import {
  handleContactDetailsIfPresent,
  resolveAndFillCvv,
  resolveAndClickPay,
  resolveOtpInput,
  verifyBankOtpScreenWithLLM,
} from './llm-gateway-agent';

export interface OtpPromptContext {
  db?: any;
  portalAccountId?: string;
  portalAccountLabel?: string;
  attemptId?: string;
  phoneNumber?: string | null;
  telegramChatId?: string | null;
  cardName?: string;
  cardLast4?: string;
  benefitName?: string;
  provider?: string;
  category?: string;
  voucherValue?: number | string;
}

export interface PaymentAutomationResult {
  status: 'confirmed' | 'otp_required' | 'failed' | 'timeout';
  bookingReference?: string;
  gateway?: string;
  error?: string;
}

/**
 * Detects the active payment gateway from URL and page structure.
 */
export function detectGateway(url: string, page?: Page): string {
  if (url.includes('zagglepropel.com') || url.includes('zaggle.in')) return 'Zaggle';
  if (url.includes('ccavenue.com')) return 'CCAvenue';
  if (url.includes('razorpay.com')) return 'Razorpay';
  if (url.includes('payu.in')) return 'PayU';
  if (url.includes('billdesk.com')) return 'BillDesk';
  if (page) {
    const frames = page.frames();
    if (frames.some((f) => f.url().includes('razorpay.com'))) return 'Razorpay';
    if (frames.some((f) => f.url().includes('juspay.in'))) return 'Juspay';
    if (frames.some((f) => f.url().includes('payu.in'))) return 'PayU';
  }
  return 'Generic';
}

function resolvePage(target: Page | Frame): Page {
  return 'page' in target ? (target as Frame).page() : (target as Page);
}
export { handleContactDetailsIfPresent } from './llm-gateway-agent';

const CARD_FORM_READY_SELECTORS = [
  '#green_edge_payment_cardNumber',
  '#cno',
  'input[name="card_number"]',
  'input[name="cno"]',
  'input[autocomplete*="cc-number" i]',
  'input[placeholder*="Card Number" i]',
  'input[placeholder*="16 digit" i]',
  'input[placeholder*="652500"]',
  '#card_number',
];

async function isCardFormAlreadyVisible(target: Page | Frame): Promise<boolean> {
  for (const frame of resolvePage(target).frames()) {
    try {
      const visible = await frame.evaluate((selectors) => selectors.some((selector) =>
        Array.from(document.querySelectorAll(selector)).some((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility === 'visible';
        }),
      ), CARD_FORM_READY_SELECTORS);
      if (visible) return true;
    } catch {
      // Frames can detach while the gateway navigates; inspect the remaining frames.
    }
  }
  return false;
}

/**
 * Ensures the "Card" payment method tab is selected if the gateway presents multiple payment options.
 * Skips clicking anything if card input fields are already visible, and avoids broad div selectors
 * that can match a page/form wrapper and accidentally click child buttons (e.g. Cancel Payment).
 */
export async function ensureCardTabSelected(target: Page | Frame): Promise<void> {
  if (await isCardFormAlreadyVisible(target)) {
    console.log('[gateway] Card input form already visible; skipping tab selection.');
    return;
  }

  const tabSelectors = [
    'a:has-text("Credit / Debit Card")',
    '[role="tab"]:has-text("Card"):not(:has-text("Gift Card"))',
    'button:has-text("Cards")',
    'a:has-text("Cards")',
    'button:has-text("Card"):not(:has-text("Gift Card")):not(:has-text("Cancel"))',
    'a:has-text("Debit Card")',
    'a:has-text("Credit Card")',
    'label:has-text("Cards")',
    'div[data-testid="card-tab"]',
    '#cards_tab',
    '#card_option',
    'button[value="card"]',
  ];
  for (const sel of tabSelectors) {
    try {
      const targets = getAllTargets(target);
      for (const t of targets) {
        const tab = t.locator(sel).first();
        if (await tab.isVisible({ timeout: 400 }).catch(() => false)) {
          console.log(`[gateway] Selecting Cards tab via "${sel}"...`);
          await humanClick(tab, { hesitateBeforeMs: 300, pauseAfterMs: 800 });
          return;
        }
      }
    } catch {}
  }
}

function getAllTargets(target: Page | Frame): (Page | Frame)[] {
  const page = resolvePage(target);
  return [page, ...page.frames()];
}

/**
 * Fills card details using gateway-specific or generic heuristic rules.
 */
export async function fillCardDetailsOnGateway(
  target: Page | Frame,
  details: PaymentDetails,
  options?: { phoneNumber?: string | null; email?: string | null },
): Promise<boolean> {
  const page = resolvePage(target);
  const gateway = detectGateway(page.url(), page);
  console.log(`[gateway] Detected gateway: ${gateway} (${page.url()})`);

  // Step 0: Check for Contact Details modal (common in Razorpay Standard Checkout)
  await handleContactDetailsIfPresent(target, options);

  // Step 1: Ensure Card tab is active
  await ensureCardTabSelected(target);

  let filledCount = 0;
  const targets = getAllTargets(target);
  const last4 = details.cardNumber ? details.cardNumber.slice(-4) : undefined;

  // Step 1.5: Check if there is a saved card matching the last 4 digits (e.g. Juspay / Truztee)
  // Fast bail-out if the card number input is already visible on the page.
  const cardNumberCheckSelector = [
    '#green_edge_payment_cardNumber',
    '#cno',
    'input[name="card_number"]',
    'input[name="cno"]',
    'input[id*="cardnumber" i]',
    'input[id*="card_number" i]',
    'input[id*="cardno" i]',
    'input[autocomplete*="cc-number" i]',
    'input[placeholder*="Card Number" i]',
    'input[placeholder*="16 digit" i]',
    '#card_number',
  ].join(', ');

  let cardFormAlreadyVisible = false;
  for (const t of targets) {
    try {
      if (await t.locator(cardNumberCheckSelector).first().isVisible({ timeout: 250 })) {
        cardFormAlreadyVisible = true;
        break;
      }
    } catch {}
  }

  let savedCardClicked = false;
  if (last4 && !cardFormAlreadyVisible) {
    for (let wait = 0; wait < 6; wait++) {
      const freshTargets = getAllTargets(target);
      for (const t of freshTargets) {
        try {
          const locators = [
            t.getByText(last4).first(),
            t.locator(`:has-text("${last4}")`).last(),
            t.locator(`text=${last4}`).first(),
          ];
          for (const loc of locators) {
            if (await loc.isVisible({ timeout: 400 })) {
              console.log(`[gateway] Found saved card matching ••${last4}. Gliding cursor and clicking naturally...`);
              await humanClick(loc, { hesitateBeforeMs: 600, pauseAfterMs: 1200 });
              savedCardClicked = true;
              filledCount++;
              break;
            }
          }
        } catch {}
        if (savedCardClicked) break;
      }
      if (savedCardClicked) break;
      await page.waitForTimeout(800);
    }
  }

  // 1. Fill Card Number (if not already using a saved card)
  if (!savedCardClicked && details.cardNumber) {
    const cardSelectors = [
      '#green_edge_payment_cardNumber',
      '#cno', // CCAvenue
      'input[name="card_number"]',
      'input[name="cno"]',
      'input[id*="cardnumber" i]',
      'input[id*="card_number" i]',
      'input[id*="cardno" i]',
      'input[id*="card" i]:not([id*="name" i]):not([id*="holder" i])',
      'input[autocomplete*="cc-number" i]',
      'input[placeholder*="Card Number" i]',
      'input[placeholder*="16 digit" i]',
      'input[placeholder*="652500"]',
      'input[name*="card" i]',
      '#card_number',
    ];

    for (const t of targets) {
      for (const sel of cardSelectors) {
        try {
          const input = t.locator(sel).first();
          if (await input.isVisible({ timeout: 800 })) {
            await input.click();
            await input.fill(details.cardNumber);
            await input.evaluate((el: HTMLInputElement, val: string) => {
              el.value = val;
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
            }, details.cardNumber).catch(() => {});
            console.log(`[gateway] Card number entered via "${sel}"`);
            filledCount++;
            break;
          }
        } catch {}
      }
      if (filledCount > 0) break;
    }
  }

  // 2. Fill Expiry (Month & Year) (if not using saved card)
  if (!savedCardClicked && details.expiryMonth && details.expiryYear) {
    const expCombined = `${details.expiryMonth}/${details.expiryYear.slice(-2)}`;

    // Try single combined MM/YY input first
    const combinedSelectors = [
      'input[name="card_expiry"]',
      'input[autocomplete*="cc-exp" i]',
      'input[placeholder*="MM/YY" i]',
      'input[placeholder*="MM / YY" i]',
      'input[placeholder*="MM/YYYY" i]',
      '#card_expiry',
    ];

    let combinedFilled = false;
    for (const t of targets) {
      for (const sel of combinedSelectors) {
        try {
          const input = t.locator(sel).first();
          if (await input.isVisible({ timeout: 800 })) {
            await input.fill(expCombined);
            console.log(`[gateway] Expiry (${expCombined}) entered via "${sel}"`);
            combinedFilled = true;
            filledCount++;
            break;
          }
        } catch {}
      }
      if (combinedFilled) break;
    }

    // Otherwise, try separate Month and Year fields (common in CCAvenue & BillDesk)
    if (!combinedFilled) {
      const monthSelectors = ['#exp_month', 'select[name="exp_month"]', 'select[name*="month" i]', 'input[name="exp_month"]'];
      const yearSelectors = ['#exp_year', 'select[name="exp_year"]', 'select[name*="year" i]', 'input[name="exp_year"]'];

      for (const t of targets) {
        for (const sel of monthSelectors) {
          try {
            const el = t.locator(sel).first();
            if (await el.isVisible({ timeout: 800 })) {
              const tagName = await el.evaluate((e) => e.tagName.toLowerCase());
              if (tagName === 'select') {
                await el.selectOption({ value: details.expiryMonth });
              } else {
                await el.fill(details.expiryMonth);
              }
              console.log(`[gateway] Expiry month entered via "${sel}"`);
              break;
            }
          } catch {}
        }

        for (const sel of yearSelectors) {
          try {
            const el = t.locator(sel).first();
            if (await el.isVisible({ timeout: 800 })) {
              const tagName = await el.evaluate((e) => e.tagName.toLowerCase());
              if (tagName === 'select') {
                const expYr = details.expiryYear ?? '';
                await el.selectOption(expYr).catch(() => el.selectOption(expYr.slice(-2)));
              } else {
                await el.fill(details.expiryYear ?? '');
              }
              console.log(`[gateway] Expiry year entered via "${sel}"`);
              filledCount++;
              break;
            }
          } catch {}
        }
      }
    }
  }

  // 3. Fill CVV (always fill across all fresh frames, especially after clicking a saved card)
  if (details.cvv) {
    const cvvSelectors = [
      'input[name*="cvv" i]',
      'input[name*="cvc" i]',
      'input[placeholder*="CVV" i]',
      'input[placeholder*="CVC" i]',
      'input[placeholder*="Security" i]',
      'input[aria-label*="cvv" i]',
      'input[aria-label*="security" i]',
      'input[autocomplete*="cc-csc" i]',
      'input[maxlength="3"]',
      'input[maxlength="4"]',
      'input[type="password"]',
      '#cvv',
      '#cvv2',
      '#card_cvv',
      '.cvv-input',
    ];

    let cvvFilled = false;
    for (let attempt = 0; attempt < 8; attempt++) {
      const freshTargets = getAllTargets(target);
      for (const t of freshTargets) {
        for (const sel of cvvSelectors) {
          try {
            const input = t.locator(sel).first();
            if (await input.isVisible({ timeout: 400 })) {
              console.log(`[gateway] Found CVV field via "${sel}". Typing CVV with human keystroke delays...`);
              await humanType(input, details.cvv, { minCharDelayMs: 120, maxCharDelayMs: 240 });
              console.log(`[gateway] CVV entered successfully.`);
              filledCount++;
              cvvFilled = true;
              await humanHesitate(800, 1500);
              break;
            }
          } catch {}
        }
        if (cvvFilled) break;
      }
      if (cvvFilled) break;
      await page.waitForTimeout(600);
    }

    if (!cvvFilled && details.cvv) {
      console.log('[gateway] Standard CVV selectors did not match. Consulting Adaptive Gateway Agent (learned cache + DOM / LLM)...');
      const resolved = await resolveAndFillCvv(page, details.cvv);
      if (resolved) {
        filledCount++;
        cvvFilled = true;
      }
    }
  }

  // 4. Fill Name on Card (if not using saved card)
  if (!savedCardClicked && details.nameOnCard) {
    const nameSelectors = [
      '#card_name', // CCAvenue
      'input[name="card_name"]',
      'input[name*="name" i]',
      'input[autocomplete*="cc-name" i]',
      'input[placeholder*="Name on Card" i]',
      'input[placeholder*="Cardholder" i]',
    ];

    let nameFilled = false;
    for (const t of targets) {
      if (nameFilled) break;
      for (const sel of nameSelectors) {
        try {
          const input = t.locator(sel).first();
          if (await input.isVisible({ timeout: 800 })) {
            await input.fill(details.nameOnCard);
            console.log(`[gateway] Name on card entered via "${sel}"`);
            nameFilled = true;
            break;
          }
        } catch {}
      }
    }
  }

  return filledCount >= (savedCardClicked ? 1 : 2);
}

/**
 * Clicks the primary payment/submit button on the gateway across all frames.
 */
export async function clickPayButton(target: Page | Frame): Promise<boolean> {
  const payBtnSelectors = [
    'button:has-text("Continue")',
    ':is(button, [role="button"]):has-text("Continue")',
    'button:has-text("Pay ₹1")',
    'button:has-text("Pay ₹2")',
    'button:has-text("Pay Rs. 1")',
    'button:has-text("Pay Rs. 2")',
    'button:has-text("Pay ₹")',
    'button:has-text("Pay Now")',
    'button:has-text("Make Payment")',
    'button:has-text("Proceed")',
    'button:has-text("Pay")',
    ':is(button, [role="button"], a):has-text("Pay")',
    ':is(button, [role="button"], a):has-text("Proceed")',
    '#pay_button',
    'button#pay_button',
    'input#pay_button',
    'input[value*="Pay" i]',
    'input[value*="Make Payment" i]',
    'button.btn-pay',
  ];

  for (let attempt = 0; attempt < 6; attempt++) {
    const targets = getAllTargets(target);
    for (const t of targets) {
      for (const sel of payBtnSelectors) {
        try {
          const btn = t.locator(sel).first();
          if (await btn.isVisible({ timeout: 500 })) {
            console.log(`[gateway] Gliding cursor and clicking pay button via "${sel}"...`);
            await humanClick(btn, { hesitateBeforeMs: 700, pauseAfterMs: 1500 });
            return true;
          }
        } catch {}
      }
    }
    await resolvePage(target).waitForTimeout(800);
  }

  // Fallback to Adaptive Gateway Agent
  console.log('[gateway] Standard Pay button selectors did not match. Consulting Adaptive Gateway Agent (learned cache + DOM / LLM)...');
  const payClicked = await resolveAndClickPay(resolvePage(target));
  if (payClicked) return true;

  return false;
}

/**
 * Searches for an active OTP input element across the page and all child iframes.
 */
export async function findOtpInput(
  page: Page,
  opts?: { allowAdaptiveFallback?: boolean },
): Promise<{ target: Page | Frame; locator: Locator } | null> {
  const otpSelectors = [
    'input[placeholder*="Enter OTP" i]',
    'input[placeholder*="OTP" i]',
    'input[placeholder*="One Time Password" i]',
    'input[name*="otp" i]',
    'input[id*="otp" i]',
    'input[autocomplete*="one-time-code" i]',
    'input[type="tel"][maxlength="6"]',
    'input[type="tel"][maxlength="4"]',
    'input[type="password"]',
    '#otp',
    '#otpPassword',
    '#txtOtp',
    '#txtOtpPassword',
    '#txtPin',
    '#login-otp',
    '#otpbox',
    '.otp-input',
    'input[id*="password" i]',
    'input[name*="password" i]',
    'input[title*="otp" i]',
    'input[aria-label*="otp" i]',
  ];

  // Check frames first (bank 3DS ACS pages are almost always embedded in an iframe)
  for (const frame of page.frames()) {
    for (const sel of otpSelectors) {
      try {
        const loc = frame.locator(sel).first();
        if (await loc.isVisible({ timeout: 800 })) {
          return { target: frame, locator: loc };
        }
      } catch {}
    }
  }

  // Check main page
  for (const sel of otpSelectors) {
    try {
      const loc = page.locator(sel).first();
      if (await loc.isVisible({ timeout: 800 })) {
        return { target: page, locator: loc };
      }
    } catch {}
  }

  if (opts?.allowAdaptiveFallback === false) {
    return null;
  }

  // Fallback to Adaptive Gateway Agent
  console.log('[gateway] Standard OTP input selectors did not match. Consulting Adaptive Gateway Agent (learned cache + DOM / LLM)...');
  const adaptiveOtp = await resolveOtpInput(page);
  if (adaptiveOtp) {
    return adaptiveOtp;
  }

  return null;
}

const GATEWAY_FAILURE_PHRASES = [
  'transaction failed',
  'payment failed',
  'transaction cancelled',
  'payment cancelled',
  'cancelled by user',
  'payment declined',
  'declined by bank',
];

export function isGatewayFailurePage(allPageTexts: string, currentUrl: string): boolean {
  const textLower = allPageTexts.toLowerCase();
  const urlLower = currentUrl.toLowerCase();
  return (
    GATEWAY_FAILURE_PHRASES.some((phrase) => textLower.includes(phrase)) ||
    urlLower.includes('failure') ||
    urlLower.includes('cancel') ||
    urlLower.includes('authorization_failed') ||
    urlLower.includes('authentication_failed') ||
    urlLower.includes('status=failed') ||
    urlLower.includes('status=failure') ||
    urlLower.includes('status=declined') ||
    urlLower.includes('status=cancelled')
  );
}

const SAFE_GATEWAY_QUERY_PARAMS = [
  'status',
  'status_id',
  'error',
  'error_code',
  'error_description',
  'error_message',
  'reason',
] as const;

/**
 * Extracts a concise, non-sensitive diagnostic summary from a gateway failure
 * redirect URL and visible page text. Uses an explicit allow-list so tokens,
 * signatures, booking/order IDs, OTPs, and phone numbers are never included.
 */
export function extractGatewayDiagnosticDetails(
  finalUrl: string,
  finalText: string,
  fallbackReason?: string | null,
): string {
  const parts: string[] = [];

  try {
    const parsed = new URL(finalUrl);
    const paramParts: string[] = [];
    for (const key of SAFE_GATEWAY_QUERY_PARAMS) {
      const val = parsed.searchParams.get(key)?.trim();
      if (val) {
        paramParts.push(`${key}=${val.slice(0, 60)}`);
      }
    }
    if (paramParts.length > 0) {
      parts.push(`Gateway status: ${paramParts.join(', ')}`);
    }
  } catch {
    // Ignore malformed URLs
  }

  const normalizedText = (finalText || '').replace(/\s+/g, ' ').trim();
  const lowerText = normalizedText.toLowerCase();
  const matchedPhrase = GATEWAY_FAILURE_PHRASES.find((phrase) => lowerText.includes(phrase));
  if (matchedPhrase) {
    const idx = lowerText.indexOf(matchedPhrase);
    const start = Math.max(0, idx - 30);
    const end = Math.min(normalizedText.length, idx + matchedPhrase.length + 70);
    const snippet = normalizedText.slice(start, end).trim();
    if (snippet) {
      parts.push(`Page message: "${snippet}"`);
    }
  }

  if (fallbackReason && fallbackReason.trim()) {
    parts.push(`Reason: ${fallbackReason.trim().slice(0, 160)}`);
  }

  if (parts.length === 0) {
    const hostPath = finalUrl.split('?')[0];
    return `No explicit status returned (stopped at ${hostPath || 'unknown page'}).`;
  }

  return parts.join(' | ');
}

/**
 * Detects if the bank 3DS ACS page rejected the entered OTP.
 * Returns the error description if an invalid OTP error is displayed, or null.
 */
export async function checkBankOtpError(
  page: Page,
  precollectedFrameTexts?: string[],
): Promise<string | null> {
  const errorPhrases = [
    'invalid otp',
    'incorrect otp',
    'wrong otp',
    'otp entered is incorrect',
    'authentication failed',
    'invalid one time password',
    'please enter valid otp',
    'otp validation failed',
    'invalid / expired otp',
    'entered otp is wrong',
    'failed to validate otp',
    're-enter otp',
    'incorrect password',
    'invalid credentials',
    'invalid code',
    'maximum attempts',
    'invalid or expired',
    'please enter the correct otp',
    'you have entered an invalid otp',
    'authentication unsuccessful',
    'otp verification failed',
    'incorrect otp entered',
    'entered incorrect otp',
    'invalid pin/otp',
    'otp timed out',
    'otp has expired',
    'incorrect code',
  ];

  const targets = [page, ...page.frames()];
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    try {
      const rawText =
        precollectedFrameTexts && i < precollectedFrameTexts.length
          ? precollectedFrameTexts[i]
          : await t.evaluate(() => document.body?.innerText || '');
      const text = rawText.toLowerCase();
      for (const phrase of errorPhrases) {
        if (text.includes(phrase)) {
          return phrase;
        }
      }

      // Check specific error elements
      const errorMsg = await t.evaluate(() => {
        const errorSelectors = [
          '.error-message',
          '.errorMessage',
          '.err-msg',
          '.error',
          '#error',
          '#errMsg',
          '#lblMessage',
          '#errMessage',
          'span[style*="red"]',
          'font[color="red"]',
          '.text-danger',
          '.alert-danger',
        ];
        for (const sel of errorSelectors) {
          const el = document.querySelector(sel);
          if (el) {
            const txt = (el.textContent || '').trim();
            if (
              txt.length > 3 &&
              (txt.toLowerCase().includes('otp') ||
                txt.toLowerCase().includes('invalid') ||
                txt.toLowerCase().includes('incorrect') ||
                txt.toLowerCase().includes('failed'))
            ) {
              return txt;
            }
          }
        }
        return null;
      });

      if (errorMsg) return errorMsg;
    } catch {}
  }

  return null;
}

/**
 * Prompts the user interactively in the terminal for the OTP with a timeout,
 * while simultaneously watching if the user fills it directly in the open browser window.
 */
export async function promptForOtpAndSubmit(
  page: Page,
  contextOptions?: OtpPromptContext,
  timeoutMs: number = 180000,
): Promise<boolean> {
  console.log('[gateway] Verifying active Bank OTP verification screen before notifying...');
  let isOtpConfirmed = false;
  // Deterministic DOM fast-path first: avoid LLM Vision call when OTP input is already present.
  const deterministicOtpInput = await findOtpInput(page, { allowAdaptiveFallback: false });
  if (deterministicOtpInput) {
    console.log('[gateway] ✓ Confirmed Bank OTP screen via DOM OTP input field.');
    isOtpConfirmed = true;
  }
  if (!isOtpConfirmed) {
    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (apiKey) {
      isOtpConfirmed = await verifyBankOtpScreenWithLLM(page, { maxWaitSec: 15 });
    }
  }
  if (!isOtpConfirmed) {
    const hasOtpInput = await findOtpInput(page);
    if (hasOtpInput) {
      console.log('[gateway] ✓ Confirmed Bank OTP screen via adaptive OTP input resolution.');
      isOtpConfirmed = true;
    }
  }

  if (!isOtpConfirmed) {
    console.warn('[gateway] ⚠️ Bank OTP screen could not be confirmed. Suppressing OTP notifications to prevent false alert.');
    return false;
  }

  console.log(`\n======================================================`);
  console.log(`📲 3D-SECURE BANK OTP VERIFICATION REQUIRED (Verified by LLM Vision)`);
  console.log(`Current URL: ${page.url()}`);
  if (contextOptions?.telegramChatId) {
    console.log(`💬 Telegram OTP Prompt dispatched to Chat ID: ${contextOptions.telegramChatId}`);
  } else if (contextOptions?.phoneNumber) {
    console.log(`💬 WhatsApp Notification dispatched to: ${contextOptions.phoneNumber}`);
  }
  console.log(`👉 Enter OTP in terminal, reply on Telegram/WhatsApp, or type in browser.`);
  console.log(`======================================================\n`);

  let challengeId: string | null = null;

  // 1. If Telegram Chat ID and DB are provided, prioritize Telegram
  if (contextOptions?.db && contextOptions?.telegramChatId && contextOptions?.portalAccountId) {
    try {
      const expiresAt = new Date(Date.now() + 2 * 60 * 1000);
      const [challenge] = await contextOptions.db
        .insert(schema.portalOrderOtpChallenges)
        .values({
          attemptId: contextOptions.attemptId,
          portalAccountId: contextOptions.portalAccountId,
          channel: 'telegram',
          telegramChatId: contextOptions.telegramChatId,
          phoneNumber: contextOptions.phoneNumber || null,
          status: 'pending',
          expiresAt,
        })
        .returning();

      if (challenge) {
        challengeId = challenge.id;
        const tg = getTelegramClient();
        await tg.sendOtpPrompt({
          chatId: contextOptions.telegramChatId,
          cardName: contextOptions.cardName || 'RuPay Card',
          cardLast4: contextOptions.cardLast4,
          portalAccountLabel: contextOptions.portalAccountLabel,
          benefitName: contextOptions.benefitName || 'RuPay Benefit',
          provider: contextOptions.provider,
          category: contextOptions.category,
          voucherValue: contextOptions.voucherValue,
          amount: 1,
          timeoutMinutes: 3,
        });
        console.log(`[gateway] Telegram OTP challenge initiated (id: ${challengeId}).`);
      }
    } catch (e) {
      console.error('[gateway] Failed to dispatch Telegram prompt:', e);
    }
  } else if (contextOptions?.db && contextOptions?.phoneNumber && contextOptions?.portalAccountId) {
    // 2. Otherwise fall back to WhatsApp if phone number is provided
    try {
      const expiresAt = new Date(Date.now() + 2 * 60 * 1000);
      const [challenge] = await contextOptions.db
        .insert(schema.portalOrderOtpChallenges)
        .values({
          attemptId: contextOptions.attemptId,
          portalAccountId: contextOptions.portalAccountId,
          channel: 'whatsapp',
          phoneNumber: contextOptions.phoneNumber,
          status: 'pending',
          expiresAt,
        })
        .returning();

      if (challenge) {
        challengeId = challenge.id;
        const whatsapp = getWhatsAppClient();
        await whatsapp.sendOtpPrompt({
          to: contextOptions.phoneNumber,
          cardName: contextOptions.cardName || 'RuPay Card',
          benefitName: contextOptions.benefitName || 'RuPay Benefit',
          amount: 2,
          timeoutMinutes: 2,
        });
        console.log(`[gateway] WhatsApp OTP challenge initiated (id: ${challengeId}).`);
      }
    } catch (e) {
      console.error('[gateway] Failed to dispatch WhatsApp prompt:', e);
    }
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise<boolean>((resolve) => {
    let resolved = false;
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      resolved = true;
      if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
      }
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      rl.close();
    };

    async function injectOtp(otp: string, source: string): Promise<boolean> {
      console.log(`\n[gateway] >>> Injecting OTP (${source}): ${otp} into bank ACS page <<<`);
      const otpInput = await findOtpInput(page);
      if (!otpInput) {
        console.log('[gateway] Could not locate OTP input field automatically. Please submit in browser.');
        return false;
      }

      await otpInput.locator.click({ timeout: 3000 }).catch(() => {});
      await otpInput.locator.fill('').catch(() => {});
      // Type OTP digit-by-digit like a real user so ACS pages receive genuine
      // keyboard events (some 3DS2 pages like Wibmo react to keyup/input per digit).
      let typedSequentially = false;
      try {
        await otpInput.locator.pressSequentially(otp, {
          delay: 110 + Math.floor(Math.random() * 50),
        });
        typedSequentially = true;
      } catch {
        await otpInput.locator.fill(otp);
      }
      console.log(
        `[gateway] OTP ${typedSequentially ? 'typed digit-by-digit' : 'filled'}! Waiting briefly to check for ACS auto-submit...`,
      );

      // Wait up to 1.2s for banks (e.g. Wibmo) that auto-submit on the last digit
      // so we don't fire a duplicate Submit click mid-flight.
      const preClickUrl = resolvePage(page).url();
      let autoSubmitted = false;
      for (let i = 0; i < 6; i++) {
        await resolvePage(page).waitForTimeout(200);
        const nowUrl = resolvePage(page).url();
        if (nowUrl !== preClickUrl) {
          autoSubmitted = true;
          break;
        }
        const stillThere = await findOtpInput(page, { allowAdaptiveFallback: false });
        if (!stillThere) {
          autoSubmitted = true;
          break;
        }
      }
      if (autoSubmitted) {
        console.log('[gateway] ✓ ACS page auto-submitted or transitioned after OTP entry; skipping Submit click.');
        return true;
      }
      console.log('[gateway] Locating Submit/Verify button inside bank ACS frame...');

      // Bank submit buttons:
      // Strictly target Submit / Verify / Proceed / Confirm.
      // NEVER match "Continue", which collides with host-page backdrop / Truztee modal and cancels Razorpay!
      const bankSubmitSelectors = [
        'input[type="submit"]',
        'button[type="submit"]',
        'input[value*="submit" i]',
        'input[value*="verify" i]',
        'input[value*="confirm" i]',
        'input[value*="proceed" i]',
        'input[value*="pay" i]',
        'input[type="button"][value*="submit" i]',
        'input[type="button"][value*="verify" i]',
        'input[type="button"][value*="confirm" i]',
        'input[type="button"][value*="proceed" i]',
        'button:has-text("Submit")',
        'button:has-text("SUBMIT")',
        'button:has-text("Verify")',
        'button:has-text("VERIFY")',
        'button:has-text("Confirm")',
        'button:has-text("CONFIRM")',
        'button:has-text("Proceed")',
        'button:has-text("PROCEED")',
        'button:has-text("Make Payment")',
        'button:has-text("Pay")',
        '#btnSubmit',
        '#submitBtn',
        '#btn_submit',
        '#submit',
        '#Submit',
        '#SUBMIT',
        '#verifyBtn',
        '#btnVerify',
        '#confirmBtn',
        '#proceedBtn',
        '#login-submit',
        '[id*="submit" i]:not([id*="cancel" i]):not([id*="resend" i])',
        '[name*="submit" i]:not([name*="cancel" i]):not([name*="resend" i])',
        'button[id*="verify" i]',
        'button[name*="verify" i]',
        'a:has-text("Submit")',
        'a:has-text("SUBMIT")',
        'a:has-text("Verify")',
        'a:has-text("VERIFY")',
        'a[id*="submit" i]',
        'a[id*="verify" i]',
      ];

      // Targets: Search ONLY inside otpInput.target (the bank ACS frame/page),
      // and any child or sibling payment frames. NEVER the host page 'page' outside the gateway!
      const candidateTargets: (Page | Frame)[] = [otpInput.target];
      if (otpInput.target !== page) {
        for (const f of page.frames()) {
          if (f !== otpInput.target && f !== page.mainFrame()) {
            const u = f.url().toLowerCase();
            if (u.includes('razorpay') || u.includes('bank') || u.includes('acs') || u.includes('card') || u.includes('otp')) {
              candidateTargets.push(f);
            }
          }
        }
      }

      let clicked = false;
      for (const t of candidateTargets) {
        for (const sel of bankSubmitSelectors) {
          try {
            const elements = await t.locator(sel).all();
            for (const el of elements) {
              if (await el.isVisible({ timeout: 1500 })) {
                // Ensure button is not Cancel, Resend, or Back
                const btnText = (await el.innerText().catch(() => '')) || (await el.getAttribute('value').catch(() => '')) || '';
                const lower = btnText.toLowerCase();
                if (lower.includes('cancel') || lower.includes('resend') || lower.includes('back')) {
                  continue;
                }

                console.log(`[gateway] Clicking visible bank OTP submit via "${sel}"...`);
                // Submit ONCE: calling el.evaluate(b => b.click()) after el.click()
                // double-submits Wibmo/3DS OTP forms (causing AUTHORIZATION_FAILED)
                // and hangs for ~30s when the first click triggers immediate navigation.
                try {
                  await el.click({ timeout: 3000, force: true });
                } catch {
                  await el.evaluate((b: HTMLElement) => b.click()).catch(() => {});
                }
                console.log(`[gateway] Clicked visible bank OTP submit via "${sel}".`);
                clicked = true;
                break;
              }
            }
          } catch {}
          if (clicked) break;
        }
        if (clicked) break;
      }

      // If button not clicked via selectors, evaluate DOM directly inside candidate targets for any button/link with Submit/Verify text
      if (!clicked) {
        for (const t of candidateTargets) {
          try {
            const clickedInDom = await t.evaluate(() => {
              const candidates = Array.from(document.querySelectorAll('button, input[type="button"], input[type="submit"], a, [role="button"]'));
              for (const el of candidates) {
                const text = ((el as HTMLElement).innerText || (el as HTMLInputElement).value || '').trim().toLowerCase();
                const isVisible = (el as HTMLElement).offsetWidth > 0 && (el as HTMLElement).offsetHeight > 0;
                if (
                  isVisible &&
                  (text === 'submit' || text === 'verify' || text === 'proceed' || text === 'confirm' || text === 'pay' || text === 'make payment')
                ) {
                  (el as HTMLElement).click();
                  return true;
                }
              }
              return false;
            });
            if (clickedInDom) {
              console.log('[gateway] Clicked OTP submit button via DOM text match inside bank frame.');
              clicked = true;
              break;
            }
          } catch {}
        }
      }

      // Only dispatch Enter / form submit if we couldn't click a visible submit button.
      // Calling press('Enter') after click() can hang waiting for a detached ACS input
      // or double-submit the OTP and trigger bank AUTHORIZATION_FAILED.
      if (!clicked) {
        try {
          await otpInput.locator.press('Enter', { timeout: 2000 }).catch(() => {});
          await otpInput.locator.evaluate((input: HTMLInputElement) => {
            if (input.form) {
              if (typeof input.form.requestSubmit === 'function') {
                input.form.requestSubmit();
              } else {
                input.form.submit();
              }
            }
          }).catch(() => {});
          console.log('[gateway] Dispatched Enter key & form.requestSubmit() on OTP input.');
        } catch (e: any) {
          console.warn('[gateway] Pressing Enter / form submit failed:', e?.message || e);
        }
      }

      return clicked || true;
    }

    let otpAttemptCount = 0;
    const maxOtpAttempts = 3;
    let lastProcessedOtp: string | null = null;
    let isSubmitting = false;

    async function handleOtpSubmission(otp: string, source: string): Promise<void> {
      if (isSubmitting) return;
      isSubmitting = true;

      try {
        console.log(`\n[gateway] >>> Handling OTP attempt #${otpAttemptCount + 1} (${source}): ${otp} <<<`);
        await injectOtp(otp, source);

        // Wait and poll for bank 3DS validation response / state change
        console.log('[gateway] Waiting for bank 3DS verification response...');
        for (let waitSec = 1; waitSec <= 25; waitSec++) {
          await resolvePage(page).waitForTimeout(1000);

          // Collect innerText across all frames once per tick and reuse for both OTP error & failure checks.
          const resolvedPage = resolvePage(page);
          const frameTargets = [resolvedPage, ...resolvedPage.frames()];
          const frameTexts = await Promise.all(
            frameTargets.map((t) => t.evaluate(() => document.body?.innerText || '').catch(() => '')),
          );
          const allTexts = frameTexts.join(' ').toLowerCase();

          // 1. Check if bank 3DS screen shows an invalid OTP error
          const bankError = await checkBankOtpError(page, frameTexts);

          if (bankError) {
            otpAttemptCount++;
            console.warn(`\n⚠️ [gateway] Bank rejected OTP (${bankError}). Attempt ${otpAttemptCount}/${maxOtpAttempts}.`);

            if (otpAttemptCount < maxOtpAttempts) {
              // Notify user via Telegram that the OTP was incorrect and request retry
              if (contextOptions?.telegramChatId) {
                try {
                  const tg = getTelegramClient();
                  await tg.sendOtpPrompt({
                    chatId: contextOptions.telegramChatId,
                    cardName: contextOptions.cardName || 'RuPay Card',
                    cardLast4: contextOptions.cardLast4,
                    portalAccountLabel: contextOptions.portalAccountLabel,
                    benefitName: contextOptions.benefitName || 'RuPay Benefit',
                    provider: contextOptions.provider,
                    category: contextOptions.category,
                    voucherValue: contextOptions.voucherValue,
                    amount: 1,
                    timeoutMinutes: 2,
                    isRetry: true,
                    errorMessage: `Bank reported: "${bankError}".`,
                  });
                  console.log('[gateway] 💬 Dispatched "Wrong OTP" retry prompt to Telegram.');
                } catch (err) {
                  console.error('[gateway] Failed to send Telegram retry prompt:', err);
                }
              }

              // Reset DB challenge status to 'pending' so Telegram webhook captures the user's next reply
              if (challengeId && contextOptions?.db) {
                try {
                  await contextOptions.db
                    .update(schema.portalOrderOtpChallenges)
                    .set({
                      status: 'pending',
                      otpCode: null,
                      expiresAt: new Date(Date.now() + 3 * 60 * 1000), // extend 3 mins
                      updatedAt: new Date(),
                    })
                    .where(eq(schema.portalOrderOtpChallenges.id, challengeId));
                  console.log(`[gateway] Reset DB challenge ${challengeId} to 'pending' for retry.`);
                } catch (err) {
                  console.error('[gateway] Failed to reset challenge in DB:', err);
                }
              }

              lastProcessedOtp = null;

              // Clear the OTP input field on the page for clean re-entry
              const otpInput = await findOtpInput(page);
              if (otpInput) {
                await otpInput.locator.fill('').catch(() => {});
              }

              // Prompt terminal again
              promptTerminal();
              isSubmitting = false;
              return; // Continue polling!
            } else {
              console.error('[gateway] ❌ Maximum OTP attempts exceeded.');
              cleanup();
              resolve(false);
              return;
            }
          }

          // 2. Check for definitive failure / cancellation at bank or gateway level across all frames
          const currUrl = resolvedPage.url().toLowerCase();
          const isDefinitiveFailure = isGatewayFailurePage(allTexts, currUrl);

          if (isDefinitiveFailure) {
            console.error(`[gateway] ❌ Bank/gateway reported definitive failure after OTP submission.`);
            cleanup();
            resolve(false);
            return;
          }

          // 3. Check if screen transitioned away from bank ACS screen or reached success
          const isPostPaymentSuccess =
            currUrl.includes('success') ||
            currUrl.includes('confirm') ||
            currUrl.includes('truztee.com/#/myaccount') ||
            currUrl.includes('truztee.com/#/view-redeemed-offers');

          const otpInputStillPresent = await findOtpInput(page, { allowAdaptiveFallback: false });
          if (isPostPaymentSuccess || (!otpInputStillPresent && waitSec >= 3)) {
            console.log(`[gateway] ✓ Bank OTP accepted or transitioned from ACS screen after ${waitSec}s (URL: ${resolvePage(page).url()})`);
            cleanup();
            resolve(true);
            return;
          }

          if (waitSec % 5 === 0) {
            console.log(`[gateway] Waiting for bank 3DS processing (${waitSec}s / 25s)...`);
          }
        }

        // If after 25s loop finished, check if OTP input is still there
        const remainingOtpInput = await findOtpInput(page, { allowAdaptiveFallback: false });
        if (!remainingOtpInput) {
          console.log('[gateway] ✓ OTP input is no longer present; transition assumed complete.');
          cleanup();
          resolve(true);
        } else {
          console.warn('[gateway] ⚠️ Bank screen did not transition after 25s. Handing off to transaction monitor...');
          cleanup();
          resolve(true);
        }
      } finally {
        isSubmitting = false;
      }
    }

    // Terminal stdin prompt
    function promptTerminal() {
      if (resolved) return;
      rl.question('👉 Enter OTP: ', async (otpAnswer) => {
        if (resolved) return;
        const trimmedOtp = otpAnswer.trim();
        if (trimmedOtp) {
          await handleOtpSubmission(trimmedOtp, 'terminal');
        }
      });
    }
    promptTerminal();

    // Background watcher: checks Telegram/WhatsApp DB challenge AND browser navigation
    let isPolling = false;
    pollInterval = setInterval(async () => {
      if (resolved || isSubmitting || isPolling) {
        if (resolved && pollInterval) {
          clearInterval(pollInterval);
          pollInterval = null;
        }
        return;
      }

      isPolling = true;
      try {
        // 1. Check if Telegram/WhatsApp Webhook populated the OTP in database
        if (challengeId && contextOptions?.db) {
          try {
            const [ch] = await contextOptions.db
              .select()
              .from(schema.portalOrderOtpChallenges)
              .where(eq(schema.portalOrderOtpChallenges.id, challengeId));

            if (ch && ch.status === 'received' && ch.otpCode && ch.otpCode !== lastProcessedOtp) {
              const channelName = ch.channel === 'telegram' ? 'Telegram' : ch.channel === 'whatsapp' ? 'WhatsApp' : 'Webhook';
              console.log(`\n🎉 Received OTP "${ch.otpCode}" via ${channelName}!`);
              lastProcessedOtp = ch.otpCode;
              await handleOtpSubmission(ch.otpCode, channelName);
              return;
            }
          } catch (err) {
            // Ignore transient db poll errors
          }
        }

        // 2. Check if user typed and submitted directly in the browser window
        const currUrl = resolvePage(page).url().toLowerCase();
        const isPostPaymentSuccess =
          currUrl.includes('success') ||
          currUrl.includes('confirm') ||
          currUrl.includes('truztee.com/#/myaccount') ||
          currUrl.includes('truztee.com/#/view-redeemed-offers');

        if (isPostPaymentSuccess) {
          console.log(`\n✓ Detected gateway completion in browser! (URL: ${currUrl})`);
          cleanup();
          resolve(true);
        }
      } finally {
        isPolling = false;
      }
    }, 1000);

    // Timeout
    timeoutTimer = setTimeout(() => {
      if (!resolved && !isSubmitting) {
        console.log('\n⚠️ OTP entry timed out.');
        cleanup();
        resolve(false);
      }
    }, timeoutMs);
  });
}
