import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { convert, parse } from '../src/index';
import type { ConvertOptions, Dialect } from '../src/types';

/** The expression convert gives, or the error code. */
function out(input: string, to: Dialect, opts: ConvertOptions) {
  const r = convert(input, to, opts);
  return r.ok ? r.value.expression : `error:${r.error.code}`;
}

function err(input: string, to: Dialect, opts: ConvertOptions) {
  const r = convert(input, to, opts);
  return r.ok ? r.value : { code: r.error.code, span: r.error.span };
}

function notes(input: string, to: Dialect, opts: ConvertOptions) {
  const r = convert(input, to, opts);
  return r.ok ? r.value.notes.map((n) => n.code) : `error:${r.error.code}`;
}

describe('convert: entry point', () => {
  it('returns the source unchanged when the dialect does not change', () => {
    expect(convert('0 2 * * 1', 'vixie', { dialect: 'vixie' }))
      .toEqual({ ok: true, value: { expression: '0 2 * * 1', from: 'vixie', notes: [] } });
  });

  it('rejects an unknown target dialect', () => {
    expect(err('0 2 * * 1', 'nope' as never, {})).toEqual({ code: 'unknown-dialect', span: [0, 0] });
  });

  it('passes parse errors through', () => {
    expect(out('0 99 * * *', 'quartz', { dialect: 'vixie' })).toBe('error:out-of-range');
  });

  it('refuses a term the source dialect itself does not support', () => {
    expect(err('0 2 L * *', 'kubernetes', { dialect: 'vixie' })).toEqual({ code: 'not-in-source', span: [4, 5] });
  });

  it('accepts a parsed Schedule', () => {
    const s = parse('0 2 * * 1', { dialect: 'vixie' });
    if (!s.ok) throw new Error('parse failed');
    expect(out(s.value as never, 'vixie', {})).toBe('0 2 * * 1');
  });

  it('converts the same schedule between the five dialects', () => {
    expect(out('0 2 * * 1', 'quartz', { dialect: 'vixie' })).toBe('0 0 2 ? * 2');
    expect(out('0 2 * * MON', 'aws', { dialect: 'vixie' })).toBe('cron(0 2 ? * MON *)');
    expect(out('0 0 2 ? * 2', 'vixie', { dialect: 'quartz' })).toBe('0 2 * * 1');
    expect(out('0 2 * * 1', 'kubernetes', { dialect: 'vixie' })).toBe('0 2 * * 1');
    expect(out('cron(0 2 ? * MON *)', 'github-actions', { dialect: 'aws' })).toBe('0 2 * * MON');
  });

  it('refuses a seconds field other than 0', () => {
    expect(err('30 0 2 * * ?', 'vixie', { dialect: 'quartz' })).toEqual({ code: 'seconds', span: [0, 2] });
  });

  it('writes a single value with a step as a range for vixie', () => {
    expect(out('0 5/15 * * * ?', 'vixie', { dialect: 'quartz' })).toBe('5-59/15 * * * *');
  });

  it('refuses a year where the target has none, or out of its range', () => {
    expect(err('0 0 2 * * ? 2027', 'vixie', { dialect: 'quartz' })).toEqual({ code: 'year', span: [12, 16] });
    expect(out('cron(0 2 * * ? 2150)', 'quartz', { dialect: 'aws' })).toBe('error:year');
  });

  it('carries years between quartz and aws', () => {
    expect(out('cron(0 2 * * ? *)', 'quartz', { dialect: 'aws' })).toBe('0 0 2 * * ?');
    expect(out('0 0 2 * * ? 2027', 'aws', { dialect: 'quartz' })).toBe('cron(0 2 * * ? 2027)');
    expect(out('0 0 2 * * ?', 'aws', { dialect: 'quartz' })).toBe('cron(0 2 * * ? *)');
  });

  it('keeps Friday to Sunday when the target numbers Sunday differently', () => {
    const r = convert('0 2 * * 5-7', 'kubernetes', { dialect: 'vixie' });
    if (!r.ok) throw new Error(r.error.message);
    const s = parse(r.value.expression, { dialect: 'kubernetes' });
    expect(s.ok && s.value.fields[4].values).toEqual([0, 5, 6]);
  });

  it('never throws', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), fc.anything(), (a, b, c) => {
        expect(() => convert(a as never, b as never, c as never)).not.toThrow();
      }),
      { numRuns: 500 },
    );
  });
});
