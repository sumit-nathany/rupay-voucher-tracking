import type { BrowserContext, Page } from 'playwright';

export interface BrowserSessionConfigOptions {
  headless: boolean;
  platform?: NodeJS.Platform;
  isRoot?: boolean;
  env?: NodeJS.ProcessEnv;
}

export interface BrowserSessionConfig {
  viewport: { width: number; height: number };
  screen: { width: number; height: number };
  deviceScaleFactor: number;
  isMobile: boolean;
  hasTouch: boolean;
  locale: string;
  timezoneId: string;
  colorScheme: 'light' | 'dark' | 'no-preference';
  reducedMotion: 'reduce' | 'no-preference';
  extraHTTPHeaders: Record<string, string>;
  args: string[];
  userAgent?: string;
}

const DEFAULT_SCREEN = { width: 1440, height: 900 };
const DEFAULT_VIEWPORT = { width: 1440, height: 810 };
const DEFAULT_LOCALE = 'en-IN';
const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const DEFAULT_ACCEPT_LANGUAGE = 'en-IN,en-GB;q=0.9,en-US;q=0.8,en;q=0.7';

/**
 * Strips `HeadlessChrome/` to `Chrome/` while preserving the exact Chromium
 * version so userAgent, Client Hints, and browser behavior stay aligned.
 */
export function normalizeUserAgent(rawUa: string): string {
  return rawUa.replace(/HeadlessChrome\//g, 'Chrome/');
}

/**
 * Extracts the major Chrome version from a User-Agent string, if present.
 */
export function extractChromeMajorVersion(ua: string): string | null {
  const match = ua.match(/(?:Headless)?Chrome\/(\d+)/);
  return match ? match[1] : null;
}

/**
 * Builds consistent `Sec-CH-UA` headers matching the given User-Agent.
 */
export function buildClientHintHeaders(ua: string, platform: NodeJS.Platform): Record<string, string> {
  const major = extractChromeMajorVersion(ua);
  const chPlatform =
    platform === 'darwin' ? '"macOS"' : platform === 'win32' ? '"Windows"' : '"Linux"';

  const headers: Record<string, string> = {
    'Sec-CH-UA-Mobile': '?0',
    'Sec-CH-UA-Platform': chPlatform,
  };

  if (major) {
    headers['Sec-CH-UA'] = `"Chromium";v="${major}", "Google Chrome";v="${major}", "Not_A Brand";v="99"`;
  }

  return headers;
}

/**
 * Builds realistic, internally consistent desktop browser launch & context
 * options for headless Cloud Run executions targeting Indian banking/portal sites.
 */
export function buildBrowserSessionConfig(opts: BrowserSessionConfigOptions): BrowserSessionConfig {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const locale = env.WORKER_LOCALE || DEFAULT_LOCALE;
  const timezoneId = env.WORKER_TIMEZONE || DEFAULT_TIMEZONE;
  const acceptLanguage = env.WORKER_ACCEPT_LANGUAGE || DEFAULT_ACCEPT_LANGUAGE;

  const args = [
    '--disable-blink-features=AutomationControlled',
    '--disable-features=IsolateOrigins,site-per-process',
    '--disable-infobars',
    `--window-size=${DEFAULT_SCREEN.width},${DEFAULT_SCREEN.height}`,
    `--lang=${locale}`,
  ];

  if (opts.headless && platform === 'linux') {
    // Use Chromium's full modern headless shell so browser APIs, PDF/plugins,
    // and UA align with desktop Chrome instead of the legacy headless shell.
    args.push('--headless=new', '--disable-dev-shm-usage');
  }

  if (opts.isRoot) {
    args.push('--no-sandbox');
  }

  const extraHTTPHeaders: Record<string, string> = {
    'Accept-Language': acceptLanguage,
  };

  const explicitUa = env.WORKER_USER_AGENT?.trim();
  const config: BrowserSessionConfig = {
    viewport: DEFAULT_VIEWPORT,
    screen: DEFAULT_SCREEN,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    locale,
    timezoneId,
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    extraHTTPHeaders,
    args,
  };

  if (explicitUa) {
    const normalized = normalizeUserAgent(explicitUa);
    config.userAgent = normalized;
    Object.assign(extraHTTPHeaders, buildClientHintHeaders(normalized, platform));
  }

  return config;
}

/**
 * Ensures page-level navigator metadata matches the configured locale/timezone
 * and avoids exposing `HeadlessChrome` or `navigator.webdriver = true`.
 */
export async function applyConsistentSessionDefaults(
  context: BrowserContext,
  page: Page,
  config: BrowserSessionConfig,
): Promise<void> {
  const languages = [config.locale, 'en-GB', 'en-US', 'en'].filter(
    (v, i, arr) => arr.indexOf(v) === i,
  );

  await context.addInitScript(
    ({ locale, langs }) => {
      try {
        Object.defineProperty(navigator, 'language', {
          get: () => locale,
          configurable: true,
        });
      } catch {}
      try {
        Object.defineProperty(navigator, 'languages', {
          get: () => langs,
          configurable: true,
        });
      } catch {}
      try {
        Object.defineProperty(navigator, 'webdriver', {
          get: () => false,
          configurable: true,
        });
      } catch {}
    },
    { locale: config.locale, langs: languages },
  );

  // If no explicit UA was provided, normalize the running binary's own UA via
  // CDP so the version always matches the real Chromium engine & TLS stack.
  if (!config.userAgent) {
    try {
      const cdp = await context.newCDPSession(page);
      const { userAgent } = (await cdp.send('Browser.getVersion')) as { userAgent?: string };
      if (userAgent && userAgent.includes('HeadlessChrome/')) {
        const normalized = normalizeUserAgent(userAgent);
        const major = extractChromeMajorVersion(normalized);
        const platformName =
          process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux';
        await cdp.send('Network.setUserAgentOverride', {
          userAgent: normalized,
          acceptLanguage: config.extraHTTPHeaders['Accept-Language'] || DEFAULT_ACCEPT_LANGUAGE,
          platform:
            process.platform === 'darwin' ? 'MacIntel' : process.platform === 'win32' ? 'Win32' : 'Linux x86_64',
          ...(major
            ? {
                userAgentMetadata: {
                  brands: [
                    { brand: 'Chromium', version: major },
                    { brand: 'Google Chrome', version: major },
                    { brand: 'Not_A Brand', version: '99' },
                  ],
                  fullVersion: normalized.match(/Chrome\/([\d.]+)/)?.[1] ?? `${major}.0.0.0`,
                  platform: platformName,
                  platformVersion: '',
                  architecture: 'x86',
                  model: '',
                  mobile: false,
                },
              }
            : {}),
        });
      }
    } catch {
      // Non-fatal: continue with default context headers.
    }
  }
}
