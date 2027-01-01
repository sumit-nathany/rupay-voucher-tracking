import { describe, expect, it, vi } from 'vitest';
import {
  DETERMINISTIC_PARSERS,
  extractSenderDomain,
  normalizeEmailText,
  parseWithRegistry,
  runDeterministicParsers,
  verifyParsedSecretsVerbatim,
  type DeterministicEmailParser,
  type ParsedInboundEmail,
} from './inbound-email-parsers';

describe('normalizeEmailText', () => {
  it('prefers non-empty plain text over html and collapses excessive whitespace', () => {
    const out = normalizeEmailText({
      text: '  Hello   RuPay   \r\n\r\n\r\n\r\nBooking ID:\tBK-123  ',
      html: '<p>Should be ignored</p>',
      subject: 'Ignored subject',
    });

    expect(out).toBe('Hello RuPay\n\nBooking ID: BK-123');
  });

  it('falls back to html when text is empty or whitespace-only', () => {
    const out = normalizeEmailText({
      text: '   \n\t  ',
      html: `
        <html>
          <head>
            <style>.hidden { color: red; }</style>
            <script>alert("x")</script>
          </head>
          <body>
            <!-- tracking pixel comment -->
            <div>Order &amp; Delivery</div>
            <p>Code: &quot;ABCD-1234&quot;<br/>PIN: &#39;9988&#39;</p>
            <table>
              <tr><td>Amount:&nbsp;&lt;500&gt;</td><td>Status: OK</td></tr>
            </table>
            <ul><li>Item 1</li><li>Item 2</li></ul>
          </body>
        </html>
      `,
    });

    expect(out).toBe(
      'Order & Delivery\n\nCode: "ABCD-1234"\nPIN: \'9988\'\n\nAmount: <500> Status: OK\n\nItem 1\nItem 2',
    );
  });

  it('does not double-unescape &amp;lt; entities', () => {
    const out = normalizeEmailText({
      html: '<p>&amp;lt;script&amp;gt;</p>',
    });
    expect(out).toBe('&lt;script&gt;');
  });

  it('falls back to subject when both text and html are empty', () => {
    expect(
      normalizeEmailText({
        text: '',
        html: '<style>body{}</style><!-- empty -->',
        subject: '  Order   Confirmed  ',
      }),
    ).toBe('Order Confirmed');
  });

  it('caps normalized text at default 12000 characters or custom maxLength', () => {
    const longText = 'a'.repeat(13000);
    expect(normalizeEmailText({ text: longText })).toHaveLength(12000);
    expect(normalizeEmailText({ text: 'hello world', maxLength: 5 })).toBe('hello');
  });
});

describe('extractSenderDomain', () => {
  it('extracts lowercase domain from standard display name + angle bracket headers', () => {
    expect(extractSenderDomain('RuPay Offers <Offers@RuPay.CO.IN>')).toBe('rupay.co.in');
    expect(extractSenderDomain('"Support @ Brand" <noreply@GyFTR.Com>')).toBe('gyftr.com');
    expect(extractSenderDomain('<voucher@mail.woohoo.in>')).toBe('mail.woohoo.in');
  });

  it('extracts lowercase domain from bare addresses without exposing local-part', () => {
    const domain = extractSenderDomain('  customer.care@HDFCBank.com  ');
    expect(domain).toBe('hdfcbank.com');
    expect(domain).not.toContain('@');
    expect(domain).not.toContain('customer');
  });

  it('returns null for missing or malformed headers', () => {
    expect(extractSenderDomain(null)).toBeNull();
    expect(extractSenderDomain(undefined)).toBeNull();
    expect(extractSenderDomain('')).toBeNull();
    expect(extractSenderDomain('No Email Here')).toBeNull();
    expect(extractSenderDomain('invalid@')).toBeNull();
    expect(extractSenderDomain('@example.com')).toBeNull();
    expect(extractSenderDomain('user@localhost')).toBeNull();
  });
});

describe('verifyParsedSecretsVerbatim', () => {
  const baseParsed: ParsedInboundEmail = {
    parserId: 'test',
    parserVersion: '1',
    kind: 'voucher_delivery',
  };

  it('passes when bookingId (case-insensitive trimmed), voucherCode, and voucherPin appear verbatim', () => {
    const text = 'Booking ID: rPy-998877\nVoucher Code: ABCD  1234\nPIN: 654321';
    const result = verifyParsedSecretsVerbatim(
      {
        ...baseParsed,
        bookingId: '  RPY-998877 ',
        voucherCode: 'ABCD 1234',
        voucherPin: '654321',
      },
      text,
    );

    expect(result).toEqual({ ok: true, unverifiedFields: [] });
  });

  it('passes when voucherCode matches across collapsed whitespace', () => {
    const text = 'Your code:\n  XY12\t\n  ZW34  ';
    expect(
      verifyParsedSecretsVerbatim(
        {
          ...baseParsed,
          voucherCode: 'XY12 ZW34',
        },
        text,
      ),
    ).toEqual({ ok: true, unverifiedFields: [] });
  });

  it('rejects voucherCode/voucherPin with wrong casing (case-sensitive check)', () => {
    const text = 'Voucher Code: AbCd1234\nPIN: ab12';
    const result = verifyParsedSecretsVerbatim(
      {
        ...baseParsed,
        voucherCode: 'ABCD1234',
        voucherPin: 'AB12',
      },
      text,
    );

    expect(result).toEqual({
      ok: false,
      unverifiedFields: ['voucherCode', 'voucherPin'],
    });
  });

  it('flags hallucinated or empty secret fields', () => {
    const text = 'Order confirmed for Amazon Pay voucher.';
    const result = verifyParsedSecretsVerbatim(
      {
        ...baseParsed,
        bookingId: 'BK-FAKE',
        voucherCode: 'HALLUCINATED',
        voucherPin: '   ',
      },
      text,
    );

    expect(result).toEqual({
      ok: false,
      unverifiedFields: ['bookingId', 'voucherCode', 'voucherPin'],
    });
  });

  it('passes when no secret fields are present', () => {
    expect(
      verifyParsedSecretsVerbatim(
        {
          ...baseParsed,
          kind: 'order_confirmation',
          merchant: 'Amazon',
          cashValue: 250,
        },
        'Amazon voucher order confirmed for Rs. 250',
      ),
    ).toEqual({ ok: true, unverifiedFields: [] });
  });
});

describe('deterministic parser registry', () => {
  it('registers RuPay Select parsers in priority order and returns null for unrelated emails', () => {
    expect(DETERMINISTIC_PARSERS.map((p) => p.id)).toEqual([
      'rupay-select-v2',
      'rupay-select-legacy-v1',
    ]);
    expect(
      runDeterministicParsers({
        senderDomain: 'rupay.co.in',
        subject: 'Voucher Delivered',
        text: 'Code: XYZ',
      }),
    ).toBeNull();
  });

  it('evaluates parsers in order and returns the first match', () => {
    const calls: string[] = [];
    const first: DeterministicEmailParser = {
      id: 'first',
      version: '1',
      parse: () => {
        calls.push('first');
        return null;
      },
    };
    const second: DeterministicEmailParser = {
      id: 'second',
      version: '1',
      parse: () => {
        calls.push('second');
        return {
          parserId: 'second',
          parserVersion: '1',
          kind: 'order_confirmation',
          bookingId: 'BK-1',
        };
      },
    };
    const third: DeterministicEmailParser = {
      id: 'third',
      version: '1',
      parse: () => {
        calls.push('third');
        return {
          parserId: 'third',
          parserVersion: '1',
          kind: 'order_confirmation',
          bookingId: 'BK-2',
        };
      },
    };

    const result = parseWithRegistry(
      { senderDomain: 'example.com', subject: 'Order', text: 'Booking BK-1' },
      [first, second, third],
    );

    expect(result?.parserId).toBe('second');
    expect(calls).toEqual(['first', 'second']);
  });

  it('enforces senderDomains allow-list case-insensitively', () => {
    const parseSpy = vi.fn(() => ({
      parserId: 'domain-gated',
      parserVersion: '1',
      kind: 'voucher_delivery' as const,
      voucherCode: 'CODE1',
    }));

    const gated: DeterministicEmailParser = {
      id: 'domain-gated',
      version: '1',
      senderDomains: ['Offers.RuPay.co.in'],
      parse: parseSpy,
    };

    expect(
      parseWithRegistry(
        { senderDomain: 'other.example.com', subject: 'Sub', text: 'CODE1' },
        [gated],
      ),
    ).toBeNull();
    expect(parseSpy).not.toHaveBeenCalled();

    expect(
      parseWithRegistry(
        { senderDomain: null, subject: 'Sub', text: 'CODE1' },
        [gated],
      ),
    ).toBeNull();
    expect(parseSpy).not.toHaveBeenCalled();

    const matched = parseWithRegistry(
      { senderDomain: 'offers.rupay.co.in', subject: 'Sub', text: 'CODE1' },
      [gated],
    );
    expect(matched?.parserId).toBe('domain-gated');
    expect(parseSpy).toHaveBeenCalledTimes(1);
  });

  it('isolates throwing parsers and returns null when no parser succeeds', () => {
    const throwing: DeterministicEmailParser = {
      id: 'broken',
      version: '1',
      parse: () => {
        throw new Error('Unexpected regex failure');
      },
    };

    expect(
      parseWithRegistry(
        { senderDomain: 'example.com', subject: 'Sub', text: 'Body' },
        [throwing],
      ),
    ).toBeNull();

    const fallback: DeterministicEmailParser = {
      id: 'healthy',
      version: '1',
      parse: () => ({
        parserId: 'healthy',
        parserVersion: '1',
        kind: 'voucher_delivery',
        voucherCode: 'SAFE-123',
      }),
    };

    const result = parseWithRegistry(
      { senderDomain: 'example.com', subject: 'Sub', text: 'SAFE-123' },
      [throwing, fallback],
    );
    expect(result?.parserId).toBe('healthy');
  });
});

describe('RuPay Select deterministic parsers', () => {
  it('parses rupay-select-v2 voucher delivery with expiry and passes verbatim check', () => {
    const text = [
      'Your RuPay Select benefit is ready.',
      'Benefit',
      'Four Fountains De-Stress Spa – 60 Minutes Swedish Body Massage',
      'Reference ID',
      'RUPS-TEST0001',
      'Coupon Code',
      'DEMO9988',
      'Valid till 26 Feb 2027 (60 days from date of issue)',
    ].join('\n');

    const parsed = runDeterministicParsers({
      senderDomain: 'truztee.com',
      subject:
        'Booking ID: RUPS-TEST0001 - RuPay Select Confirmation for Four Fountains De-Stress Spa Benefit',
      text,
    });

    expect(parsed).toEqual({
      parserId: 'rupay-select-v2',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'RUPS-TEST0001',
      merchant: 'Four Fountains De-Stress Spa',
      voucherCode: 'DEMO9988',
      expiryDate: '2027-02-26',
    });

    expect(verifyParsedSecretsVerbatim(parsed!, text)).toEqual({
      ok: true,
      unverifiedFields: [],
    });
  });

  it('parses rupay-select-v2 optional PIN and Date of Issue when present', () => {
    const text = [
      'Benefit',
      'Example Brand — Rs. 500 Gift Voucher',
      'Reference ID: RUPS-TEST0004',
      'Coupon Code: TESTCODE9999',
      'Voucher PIN',
      '4321',
      'Date of Issue: 15 Dec 2026',
      'Valid till 14 february 2027',
    ].join('\n');

    const parsed = runDeterministicParsers({
      senderDomain: 'truztee.com',
      subject: 'Booking ID: RUPS-TEST0004 - RuPay Select Confirmation for Example Brand Voucher',
      text,
    });

    expect(parsed).toEqual({
      parserId: 'rupay-select-v2',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'RUPS-TEST0004',
      merchant: 'Example Brand',
      voucherCode: 'TESTCODE9999',
      voucherPin: '4321',
      orderDate: '2026-12-15',
      expiryDate: '2027-02-14',
    });

    expect(verifyParsedSecretsVerbatim(parsed!, text)).toEqual({
      ok: true,
      unverifiedFields: [],
    });
  });

  it('parses rupay-select-v2 order confirmation when Coupon Code is Processing', () => {
    const text = [
      'Benefit',
      'Hotstar – 1 Year Super Plan',
      'Reference ID',
      'RUPS-TEST0002',
      'Coupon Code',
      'Processing',
      '(code will be sent within 24–48 hours)',
    ].join('\n');

    const parsed = runDeterministicParsers({
      senderDomain: 'truztee.com',
      subject: 'Booking ID: RUPS-TEST0002 - RuPay Select Confirmation for Hotstar Voucher',
      text,
    });

    expect(parsed).toEqual({
      parserId: 'rupay-select-v2',
      parserVersion: '1',
      kind: 'order_confirmation',
      bookingId: 'RUPS-TEST0002',
      merchant: 'Hotstar',
    });
    expect(parsed?.voucherCode).toBeUndefined();
  });

  it('parses rupay-select-v2 from normalized HTML table/div layout even when senderDomain is null', () => {
    const html = `
      <html>
        <body>
          <table role="presentation">
            <tr>
              <td>
                <div><strong>Benefit</strong></div>
                <div>Example Spa - 60 Minutes Therapy</div>
              </td>
            </tr>
            <tr>
              <td>
                <div><strong>Reference ID</strong></div>
                <div>RUPS-TEST0005</div>
              </td>
            </tr>
            <tr>
              <td>
                <div><strong>Coupon Code</strong></div>
                <div>TESTCODE123456</div>
                <p>PIN: 9876</p>
                <p>Valid till 26 Feb 2027 (60 days from date of issue)</p>
              </td>
            </tr>
          </table>
        </body>
      </html>
    `;

    const normalized = normalizeEmailText({ html });
    const parsed = runDeterministicParsers({
      senderDomain: null,
      subject: 'Fwd: Booking ID: RUPS-TEST0005 - RuPay Select Confirmation for Example Spa Benefit',
      text: normalized,
    });

    expect(parsed).toEqual({
      parserId: 'rupay-select-v2',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'RUPS-TEST0005',
      merchant: 'Example Spa',
      voucherCode: 'TESTCODE123456',
      voucherPin: '9876',
      expiryDate: '2027-02-26',
    });

    expect(verifyParsedSecretsVerbatim(parsed!, normalized)).toEqual({
      ok: true,
      unverifiedFields: [],
    });
  });

  it('parses rupay-select-legacy-v1 voucher delivery with Date of Issue and Service Provider', () => {
    const text = [
      'Please find the confirmation details of your redeemed service for Booking ID: RUPS-TEST0003.',
      'Coupon Code: TESTCODE12345678',
      'Date of Issue: 10-Oct-2026',
      'Service: Rupay - Online Shopping',
      'Service Provider: Reliance Digital',
    ].join('\n');

    const parsed = runDeterministicParsers({
      senderDomain: 'truztee.com',
      subject: 'Booking ID: RUPS-TEST0003 - RuPay Select Confirmation for Reliance Digital',
      text,
    });

    expect(parsed).toEqual({
      parserId: 'rupay-select-legacy-v1',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'RUPS-TEST0003',
      merchant: 'Reliance Digital',
      voucherCode: 'TESTCODE12345678',
      orderDate: '2026-10-10',
    });

    expect(verifyParsedSecretsVerbatim(parsed!, text)).toEqual({
      ok: true,
      unverifiedFields: [],
    });
  });

  it('parses rupay-select-legacy-v1 HTML table cells separated across lines or whitespace', () => {
    const html = `
      <p>Please find the confirmation details of your redeemed service for Booking ID: RUPS-TEST0006.</p>
      <table>
        <tr><td>Coupon Code:</td><td>DEMO7766</td><td>Pin:</td><td>5544</td></tr>
        <tr><td>Date of Issue:</td><td>05 Nov 2026</td></tr>
        <tr><td>Service:</td><td>Rupay - Entertainment</td></tr>
        <tr><td>Service Provider:</td><td>Example Cinema</td></tr>
      </table>
    `;

    const normalized = normalizeEmailText({ html });
    const parsed = runDeterministicParsers({
      senderDomain: 'truztee.com',
      subject: 'Booking ID: RUPS-TEST0006 - RuPay Select Confirmation for Example Cinema',
      text: normalized,
    });

    expect(parsed).toEqual({
      parserId: 'rupay-select-legacy-v1',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'RUPS-TEST0006',
      merchant: 'Example Cinema',
      voucherCode: 'DEMO7766',
      voucherPin: '5544',
      orderDate: '2026-11-05',
    });
  });

  it('parses rupay-select-legacy-v1 with blank or placeholder coupon code as order_confirmation', () => {
    const blankText = [
      'Please find the confirmation details of your redeemed service for Booking ID: RUPS-TEST0007.',
      'Coupon Code:',
      'Date of Issue: 10-Oct-2026',
      'Service: Rupay - Online Shopping',
      'Service Provider: Reliance Digital',
    ].join('\n');

    const blankParsed = runDeterministicParsers({
      senderDomain: 'truztee.com',
      subject: 'Booking ID: RUPS-TEST0007 - RuPay Select Confirmation for Reliance Digital',
      text: blankText,
    });

    expect(blankParsed).toEqual({
      parserId: 'rupay-select-legacy-v1',
      parserVersion: '1',
      kind: 'order_confirmation',
      bookingId: 'RUPS-TEST0007',
      merchant: 'Reliance Digital',
      orderDate: '2026-10-10',
    });
    expect(blankParsed?.voucherCode).toBeUndefined();

    const footnoteText = [
      'Please find the confirmation details of your redeemed service for Booking ID: RUPS-TEST0008.',
      'Coupon Code: (*If coupon code is not generated, it will be shared shortly)',
      'Date of Issue: 10-Oct-2026',
      'Service Provider: Reliance Digital',
    ].join('\n');

    const footnoteParsed = runDeterministicParsers({
      senderDomain: 'truztee.com',
      subject: 'Booking ID: RUPS-TEST0008 - RuPay Select Confirmation for Reliance Digital',
      text: footnoteText,
    });

    expect(footnoteParsed?.kind).toBe('order_confirmation');
    expect(footnoteParsed?.voucherCode).toBeUndefined();
  });

  it('returns null for non-RuPay promotional emails', () => {
    expect(
      runDeterministicParsers({
        senderDomain: 'promo.example.com',
        subject: 'Weekend Sale: Use Coupon Code SAVE20',
        text: [
          'Benefit',
          'Flat 20% Off Everything',
          'Reference ID',
          'PROMO-1234',
          'Coupon Code',
          'SAVE20',
        ].join('\n'),
      }),
    ).toBeNull();

    expect(
      runDeterministicParsers({
        senderDomain: 'truztee.com',
        subject: 'Monthly Newsletter',
        text: 'Check out our latest offers and benefits this season!',
      }),
    ).toBeNull();
  });

  it('ignores impossible calendar dates like 31 Feb 2027 safely', () => {
    const text = [
      'Benefit',
      'Example Spa – Massage',
      'Reference ID',
      'RUPS-TEST0009',
      'Coupon Code',
      'DEMO1122',
      'Valid till 31 Feb 2027',
    ].join('\n');

    const parsed = runDeterministicParsers({
      senderDomain: 'truztee.com',
      subject: 'Booking ID: RUPS-TEST0009 - RuPay Select Confirmation for Example Spa Benefit',
      text,
    });

    expect(parsed).toEqual({
      parserId: 'rupay-select-v2',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'RUPS-TEST0009',
      merchant: 'Example Spa',
      voucherCode: 'DEMO1122',
    });
    expect(parsed?.expiryDate).toBeUndefined();
  });

  it('parses manually forwarded Gmail emails when the forwarded header shows truztee.com', () => {
    const text = [
      '---------- Forwarded message ---------',
      'From: RuPay Select <noreply@truztee.com>',
      'Date: Tue, 29 Dec 2026 at 10:15',
      'Subject: Booking ID: RUPS-FWD0001 - RuPay Select Confirmation for Example Spa Benefit',
      '',
      'Benefit',
      'Example Spa – Massage',
      'Reference ID',
      'RUPS-FWD0001',
      'Coupon Code',
      'FWDCODE99',
      'Valid till 30 Jun 2027',
    ].join('\n');

    const parsed = runDeterministicParsers({
      senderDomain: 'gmail.com',
      subject: 'Fwd: Booking ID: RUPS-FWD0001 - RuPay Select Confirmation for Example Spa Benefit',
      text,
    });

    expect(parsed).toEqual({
      parserId: 'rupay-select-v2',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'RUPS-FWD0001',
      merchant: 'Example Spa',
      voucherCode: 'FWDCODE99',
      expiryDate: '2027-06-30',
    });
  });

  it('decodes quoted-printable soft line breaks and &ndash; in HTML emails', () => {
    const html = [
      '<html><body>',
      '<p>Dear Member,</p>',
      '<p>Benefit</p>',
      '<p>Hotstar &ndash; 1 Year Super Sub=',
      'scription</p>',
      '<p>Reference ID</p>',
      '<p>RUPS-QP00001</p>',
      '<p>C=',
      'oupon Code</p>',
      '<p>=20=20QPCODE12345=20</p>',
      '<p>Valid till 31 Jan 2027 (30 days from date of issue)</p>',
      '</body></html>',
    ].join('\n');

    const text = normalizeEmailText({
      html,
      subject: 'Booking ID: RUPS-QP00001 - RuPay Select Confirmation for Hotstar Benefit',
    });

    const parsed = runDeterministicParsers({
      senderDomain: 'truztee.com',
      subject: 'Booking ID: RUPS-QP00001 - RuPay Select Confirmation for Hotstar Benefit',
      text,
    });

    expect(parsed).toEqual({
      parserId: 'rupay-select-v2',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'RUPS-QP00001',
      merchant: 'Hotstar',
      voucherCode: 'QPCODE12345',
      expiryDate: '2027-01-31',
    });
  });
});
