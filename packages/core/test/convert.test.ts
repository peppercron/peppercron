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

  it('never throws', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), fc.anything(), (a, b, c) => {
        expect(() => convert(a as never, b as never, c as never)).not.toThrow();
      }),
      { numRuns: 500 },
    );
  });
});
