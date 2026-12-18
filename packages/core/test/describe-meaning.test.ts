import { describe, expect, it } from 'vitest';
import { createCore } from '../src/core';
import { meaningOf, pattern } from '../src/describe/meaning';
import { intlTz } from '../src/tz-intl';

const { parse } = createCore(intlTz);

describe('pattern', () => {
  it('classifies value sets', () => {
    expect(pattern([0, 1, 2, 3, 4, 5], 0, 5, true)).toEqual({ kind: 'all' });
    expect(pattern([7], 0, 59, true)).toEqual({ kind: 'single', value: 7 });
    expect(pattern([9, 10, 11, 12], 0, 23, true)).toEqual({ kind: 'range', from: 9, to: 12 });
    expect(pattern([0, 1, 2, 22, 23], 0, 23, true)).toEqual({ kind: 'range', from: 22, to: 2 });
    expect(pattern([0, 15, 30, 45], 0, 59, true)).toEqual({ kind: 'step', n: 15, divides: true });
    expect(pattern([0, 7, 14, 21, 28, 35, 42, 49, 56], 0, 59, true)).toEqual({ kind: 'step', n: 7, divides: false });
    expect(pattern([0, 15, 30, 45], 0, 59, false)).toEqual({ kind: 'list', values: [0, 15, 30, 45] });
    expect(pattern([5, 20, 35, 50], 0, 59, true)).toEqual({ kind: 'list', values: [5, 20, 35, 50] });
  });
});

const meaning = (input: string, dialect: 'vixie' | 'quartz' = 'vixie') => {
  const s = parse(input, { dialect });
  if (!s.ok) throw new Error('did not parse');
  const m = meaningOf(s.value);
  if (m.kind !== 'calendar') throw new Error('not a calendar meaning');
  return m;
};

describe('meaningOf', () => {
  it('reads two restricted day fields as OR when neither is a star', () => {
    expect(meaning('0 9 1 * 1').days.kind).toBe('either');
  });

  it('reads a day field that starts with * as making the pair AND', () => {
    expect(meaning('0 0 */2 * 1').days.kind).toBe('both');
  });

  it('reads an empty day field that the other side cannot make up for as never', () => {
    const s = parse('0 0 5-1 * *', { dialect: 'vixie' });
    if (!s.ok) throw new Error('did not parse');
    expect(meaningOf(s.value)).toEqual({ kind: 'never', span: [4, 7] });
  });

  it('reads a single day of a single month as a date that takes the month', () => {
    const m = meaning('0 0 1 1 *');
    expect(m.days).toEqual({ kind: 'date', month: 1, day: 1, span: [4, 7] });
    expect(m.months).toBeNull();
  });

  it('reads a minute step inside an hour range as a cadence narrowed by its real first and last runs', () => {
    const s = parse('*/15 9-17 * * *', { dialect: 'vixie' });
    if (!s.ok) throw new Error('did not parse');
    const m = meaningOf(s.value);
    expect(m.kind === 'calendar' && m.time).toEqual({
      kind: 'cadence',
      every: { unit: 'minute', n: 15, divides: true, span: [0, 4] },
      at: null,
      minute: null,
      hour: { pattern: { kind: 'range', from: 9, to: 17 }, first: { h: 9, m: 0, s: 0 }, last: { h: 17, m: 45, s: 0 }, span: [5, 9] },
    });
  });
});

describe('meaningOf: startup and intervals', () => {
  const of = (input: string, dialect: 'vixie' | 'kubernetes' | 'aws') => {
    const s = parse(input, { dialect });
    if (!s.ok) throw new Error('did not parse');
    return meaningOf(s.value);
  };

  it('reads @reboot as startup with the macro span', () => {
    expect(of('@reboot', 'vixie')).toEqual({ kind: 'startup', span: [0, 7] });
  });

  it('reads @every as its amounts in order', () => {
    expect(of('@every 1h30m', 'kubernetes')).toEqual({
      kind: 'interval',
      amounts: [{ value: 1, unit: 'hour' }, { value: 30, unit: 'minute' }],
      span: [0, 12],
    });
  });

  it('reads every unit Go accepts, with fractions', () => {
    const units = (input: string) => {
      const m = of(input, 'kubernetes');
      return m.kind === 'interval' ? m.amounts : m;
    };
    expect(units('@every 1h1m1s1000ms1000000us1000000000ns1000000µs1000000μs')).toEqual([
      { value: 1, unit: 'hour' }, { value: 1, unit: 'minute' }, { value: 1, unit: 'second' },
      { value: 1000, unit: 'millisecond' }, { value: 1000000, unit: 'microsecond' },
      { value: 1000000000, unit: 'nanosecond' }, { value: 1000000, unit: 'microsecond' },
      { value: 1000000, unit: 'microsecond' },
    ]);
    expect(units('@every 1.5h')).toEqual([{ value: 1.5, unit: 'hour' }]);
  });

  it('reads a duration that is not a positive whole number of seconds as the seconds it runs at', () => {
    for (const input of ['@every 0', '@every 100ms', '@every -1h', '@every 1.5s', '@every 1s500ms', '@every 1.0000001s', '@every 1.9999999s', '@every 1.9999999999s', '@every 1s0.0000001ms']) {
      expect(of(input, 'kubernetes')).toMatchObject({ amounts: [{ value: 1, unit: 'second' }] });
    }
  });

  it('reads a duration that is a hair over a whole number of seconds as the whole seconds it runs at', () => {
    expect(of('@every 1h0.0000001s', 'kubernetes')).toMatchObject({ amounts: [{ value: 1, unit: 'hour' }] });
    expect(of('@every 1m0.0000001s', 'kubernetes')).toMatchObject({ amounts: [{ value: 1, unit: 'minute' }] });
    expect(of('@every 1m30s500ms', 'kubernetes')).toMatchObject({ amounts: [{ value: 90, unit: 'second' }] });
    expect(of('@every 2h0.0000001s', 'kubernetes')).toMatchObject({ amounts: [{ value: 2, unit: 'hour' }] });
  });

  it('reads rate() as one amount', () => {
    expect(of('rate(5 minutes)', 'aws')).toEqual({ kind: 'interval', amounts: [{ value: 5, unit: 'minute' }], span: [0, 15] });
    expect(of('rate(1 day)', 'aws')).toMatchObject({ amounts: [{ value: 1, unit: 'day' }] });
  });
});
