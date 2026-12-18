import { describe, expect, it } from 'vitest';
import { createCore } from '../src/core';
import { resolveLocale } from '../src/describe/describe';
import { intlTz } from '../src/tz-intl';

const d = createCore(intlTz).describe;

describe('describe', () => {
  it('returns the parse error for a string that does not parse', () => {
    const r = d('61 * * * *', { dialect: 'vixie' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('out-of-range');
  });

  it('never throws on hostile input', () => {
    for (const bad of [null, undefined, 42, {}, { fields: 'x' }, []] as never[]) expect(d(bad).ok).toBe(false);
  });

  it('resolves locale tags', () => {
    expect(['', 'FR', 'fr_CA', 'fr-CA', 'zz', 'EN-X-PIGLATIN', undefined].map((t) => resolveLocale(t)))
      .toEqual(['en', 'fr', 'fr', 'fr', 'en', 'en-x-piglatin', 'en']);
  });

  it('parts concatenate to text and are merged by span', () => {
    const r = d('0 2 * * *', { dialect: 'vixie' });
    expect(r).toEqual({ ok: true, value: { text: 'Every day at 2:00 AM', locale: 'en',
      parts: [{ text: 'Every day ', span: null }, { text: 'at 2:00 AM', span: [0, 3] }] } });
  });

  it('describes a parsed Schedule the same as its source string', () => {
    const parsed = createCore(intlTz).parse('0 2 * * *', { dialect: 'vixie' });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(d(parsed.value)).toEqual(d('0 2 * * *', { dialect: 'vixie' }));
  });

  it('rebuilds a malformed Schedule from its own source, dialect and timezone', () => {
    const r = d({ source: '0 2 * * *', dialect: 'vixie', timezone: 'UTC', fields: [] } as never);
    expect(r.ok && r.value.text).toBe('Every day at 2:00 AM');
    const bad = d({ source: '61 * * * *', dialect: 'vixie', timezone: 'UTC', fields: [] } as never);
    expect(!bad.ok && bad.error.code).toBe('out-of-range');
  });

  it('shows zero seconds only when verbose and the dialect has a seconds field, then the timezone', () => {
    const text = (input: string, o: object) => {
      const r = d(input, o);
      return r.ok ? r.value.text : r.error.code;
    };
    expect(text('0 0 2 * * ?', { dialect: 'quartz' })).toBe('Every day at 2:00 AM');
    expect(text('0 0 2 * * ?', { dialect: 'quartz', verbose: true })).toBe('Every day at 2:00:00 AM, UTC');
    expect(text('0 2 * * *', { dialect: 'vixie', verbose: true })).toBe('Every day at 2:00 AM, UTC');
    expect(text('0 0 0 * * ?', { dialect: 'quartz', verbose: true })).toBe('Every day at midnight, UTC');
  });

  it('keeps midnight and noon as words on the 24-hour clock and pads other hours', () => {
    const text = (input: string) => {
      const r = d(input, { dialect: 'vixie', use24h: true });
      return r.ok ? r.value.text : r.error.code;
    };
    expect(text('0 0 * * *')).toBe('Every day at midnight');
    expect(text('0 12 * * *')).toBe('Every day at noon');
    expect(text('5 2 * * *')).toBe('Every day at 02:05');
  });

  it('describes every kind of schedule, so only parse errors and unparseable hand-built objects fail', () => {
    expect(d('@every 1h', { dialect: 'kubernetes' }).ok).toBe(true);
    expect(d('@reboot', { dialect: 'vixie' }).ok).toBe(true);
    expect(d('rate(5 minutes)', { dialect: 'aws' }).ok).toBe(true);
    expect(d('@every 1h30m', { dialect: 'kubernetes' })).toMatchObject({ ok: true, value: { text: 'Every 1 hour and 30 minutes' } });
  });

  it('describes a hand-built schedule whose interval it cannot read from its source', () => {
    const r = d({ source: '@every 1h', dialect: 'kubernetes', timezone: 'UTC', fields: [], interval: { seconds: 3600, raw: '@every soon', span: [0, 9] } } as never);
    expect(r).toMatchObject({ ok: true, value: { text: 'Every hour' } });
  });
});
