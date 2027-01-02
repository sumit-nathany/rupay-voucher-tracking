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
  const fullVersion = ua.match(/(?:Headless)?Chrome\/([\d.]+)/)?.[1] ?? (major ? `${major}.0.0.0` : null);
  const chPlatform =
    platform === 'darwin' ? '"macOS"' : platform === 'win32' ? '"Windows"' : '"Linux"';

  const headers: Record<string, string> = {
    'Sec-CH-UA-Mobile': '?0',
    'Sec-CH-UA-Platform': chPlatform,
  };

  if (major) {
    headers['Sec-CH-UA'] = `"Chromium";v="${major}", "Google Chrome";v="${major}", "Not_A Brand";v="99"`;
    if (fullVersion) {
      headers['Sec-CH-UA-Full-Version'] = `"${fullVersion}"`;
      headers['Sec-CH-UA-Full-Version-List'] = `"Chromium";v="${fullVersion}", "Google Chrome";v="${fullVersion}", "Not_A Brand";v="99.0.0.0"`;
    }
  }

  return headers;
}

/**
 * Builds CDP `userAgentMetadata` aligned with the running Chromium binary so
 * neither `brands` nor `fullVersionList` (`uafvl`) leaks `HeadlessChrome`.
 */
export function buildUserAgentMetadata(normalizedUa: string, platform: NodeJS.Platform) {
  const major = extractChromeMajorVersion(normalizedUa);
  if (!major) return undefined;

  const fullVersion = normalizedUa.match(/Chrome\/([\d.]+)/)?.[1] ?? `${major}.0.0.0`;
  const platformName = platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : 'Linux';

  return {
    brands: [
      { brand: 'Chromium', version: major },
      { brand: 'Google Chrome', version: major },
      { brand: 'Not_A Brand', version: '99' },
    ],
    fullVersionList: [
      { brand: 'Chromium', version: fullVersion },
      { brand: 'Google Chrome', version: fullVersion },
      { brand: 'Not_A Brand', version: '99.0.0.0' },
    ],
    fullVersion,
    platform: platformName,
    platformVersion: '',
    architecture: 'x86',
    bitness: '64',
    model: '',
    mobile: false,
    wow64: false,
  };
}

/**
 * Applies the normalized UA + full Client Hints override to a single page via CDP.
 * Safe to call on both the initial page and any popup/new tab created later.
 */
export async function applyUserAgentOverrideToPage(
  context: BrowserContext,
  page: Page,
  config: BrowserSessionConfig,
  cachedRawUa?: string,
): Promise<string | undefined> {
  if (config.userAgent) return undefined;

  try {
    const cdp = await context.newCDPSession(page);
    let rawUa = cachedRawUa;
    if (!rawUa) {
      const versionInfo = (await cdp.send('Browser.getVersion')) as { userAgent?: string };
      rawUa = versionInfo.userAgent;
    }
    if (!rawUa || !rawUa.includes('HeadlessChrome/')) {
      return rawUa;
    }

    const normalized = normalizeUserAgent(rawUa);
    const userAgentMetadata = buildUserAgentMetadata(normalized, process.platform);
    await cdp.send('Network.setUserAgentOverride', {
      userAgent: normalized,
      acceptLanguage: config.extraHTTPHeaders['Accept-Language'] || DEFAULT_ACCEPT_LANGUAGE,
      platform:
        process.platform === 'darwin' ? 'MacIntel' : process.platform === 'win32' ? 'Win32' : 'Linux x86_64',
      ...(userAgentMetadata ? { userAgentMetadata } : {}),
    });
    console.log(
      `[runner] CDP UA/Client-Hints override applied (fullVersion=${userAgentMetadata?.fullVersion ?? 'unknown'}, headlessStripped=true)`,
    );
    return rawUa;
  } catch (err) {
    console.warn('[runner] CDP UA/Client-Hints override failed:', err instanceof Error ? err.message : String(err));
    return cachedRawUa;
  }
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

  // If no explicit UA was provided, normalize the running binary's own UA and
  // Client Hints (including fullVersionList) via CDP so the version always
  // matches the real Chromium engine & TLS stack.
  await applyUserAgentOverrideToPage(context, page, config);
}
