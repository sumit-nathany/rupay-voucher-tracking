import { describe, expect, it } from 'vitest';
import {
  buildBrowserSessionConfig,
  buildClientHintHeaders,
  buildUserAgentMetadata,
  extractChromeMajorVersion,
  normalizeUserAgent,
} from './browser-session-config';

describe('browser session config', () => {
  it('defaults to Indian desktop session settings on headless Linux', () => {
    const cfg = buildBrowserSessionConfig({
      headless: true,
      platform: 'linux',
      isRoot: true,
      env: {},
    });

    expect(cfg.locale).toBe('en-IN');
    expect(cfg.timezoneId).toBe('Asia/Kolkata');
    expect(cfg.screen).toEqual({ width: 1440, height: 900 });
    expect(cfg.viewport).toEqual({ width: 1440, height: 810 });
    expect(cfg.deviceScaleFactor).toBe(1);
    expect(cfg.isMobile).toBe(false);
    expect(cfg.hasTouch).toBe(false);
    expect(cfg.extraHTTPHeaders['Accept-Language']).toContain('en-IN');
    expect(cfg.args).toContain('--headless=new');
    expect(cfg.args).toContain('--disable-dev-shm-usage');
    expect(cfg.args).toContain('--window-size=1440,900');
    expect(cfg.args).toContain('--lang=en-IN');
    expect(cfg.args).toContain('--no-sandbox');
    expect(cfg.userAgent).toBeUndefined();
  });

  it('normalizes HeadlessChrome UA without changing version', () => {
    const raw =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/156.0.8078.4 Safari/537.36';
    const normalized = normalizeUserAgent(raw);
    expect(normalized).toBe(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.4 Safari/537.36',
    );
    expect(extractChromeMajorVersion(normalized)).toBe('156');
  });

  it('aligns Sec-CH-UA headers when WORKER_USER_AGENT is explicitly set', () => {
    const cfg = buildBrowserSessionConfig({
      headless: true,
      platform: 'linux',
      env: {
        WORKER_USER_AGENT:
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/145.0.0.0 Safari/537.36',
      },
    });

    expect(cfg.userAgent).toContain('Chrome/145.0.0.0');
    expect(cfg.userAgent).not.toContain('HeadlessChrome');
    expect(cfg.extraHTTPHeaders['Sec-CH-UA']).toContain('"Google Chrome";v="145"');
    expect(cfg.extraHTTPHeaders['Sec-CH-UA-Platform']).toBe('"Linux"');
    expect(cfg.extraHTTPHeaders['Sec-CH-UA-Mobile']).toBe('?0');
  });

  it('builds platform-appropriate client hints', () => {
    const hints = buildClientHintHeaders('Chrome/156.0.0.0', 'darwin');
    expect(hints['Sec-CH-UA-Platform']).toBe('"macOS"');
    expect(hints['Sec-CH-UA']).toContain('v="156"');
    expect(hints['Sec-CH-UA-Full-Version']).toBe('"156.0.0.0"');
    expect(hints['Sec-CH-UA-Full-Version-List']).toContain('"Google Chrome";v="156.0.0.0"');
    expect(hints['Sec-CH-UA-Full-Version-List']).not.toContain('HeadlessChrome');
  });

  it('builds fullVersionList without HeadlessChrome in CDP userAgentMetadata', () => {
    const meta = buildUserAgentMetadata(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.4 Safari/537.36',
      'linux',
    );
    expect(meta).toBeDefined();
    expect(meta?.fullVersion).toBe('156.0.8078.4');
    expect(meta?.platform).toBe('Linux');
    expect(meta?.bitness).toBe('64');
    expect(meta?.wow64).toBe(false);
    expect(meta?.brands.map((b) => b.brand)).not.toContain('HeadlessChrome');
    expect(meta?.fullVersionList.map((b) => b.brand)).not.toContain('HeadlessChrome');
    expect(meta?.fullVersionList).toContainEqual({ brand: 'Google Chrome', version: '156.0.8078.4' });
  });
});
