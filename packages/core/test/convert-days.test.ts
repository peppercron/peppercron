import { describe, expect, it } from 'vitest';
import { dayRule } from '../src/convert/days';
import { getDialect } from '../src/dialects';
import { convert, parse } from '../src/index';
import type { ConvertOptions, Dialect } from '../src/types';

function out(input: string, to: Dialect, opts: ConvertOptions) {
  const r = convert(input, to, opts);
  return r.ok ? r.value.expression : { code: r.error.code, span: r.error.span };
}

function rule(expr: string, dialect: Dialect) {
  const s = parse(expr, { dialect });
  if (!s.ok) throw new Error(s.error.message);
  const f = s.value.fields;
  return dayRule(f.find((x) => x.name === 'dayOfMonth')!, f.find((x) => x.name === 'dayOfWeek')!, getDialect(dialect)!);
}

describe('dayRule', () => {
  it('reads vixie: a leading star makes AND, two restricted fields are OR', () => {
    expect(rule('0 0 * * *', 'vixie')).toBe('all');
    expect(rule('0 0 1 * *', 'vixie')).toBe('dom');
    expect(rule('0 0 * * 1', 'vixie')).toBe('dow');
    expect(rule('0 0 1 * 1', 'vixie')).toBe('or');
    expect(rule('0 0 */2 * 1', 'vixie')).toBe('and');
    expect(rule('0 0 1-31 * 1-5', 'vixie')).toBe('all');
  });

  it('reads kubernetes: */2 is not a star', () => {
    expect(rule('0 0 */2 * 1', 'kubernetes')).toBe('or');
    expect(rule('0 0 ? * 1', 'kubernetes')).toBe('dow');
  });

  it('reads quartz: ? leaves the other field to decide, otherwise AND', () => {
    expect(rule('0 0 0 * * ?', 'quartz')).toBe('all');
    expect(rule('0 0 0 1 * ?', 'quartz')).toBe('dom');
    expect(rule('0 0 0 ? * 2', 'quartz')).toBe('dow');
    expect(rule('0 0 0 L * ?', 'quartz')).toBe('dom');
    expect(rule('0 0 0 1 * 2', 'quartz')).toBe('and');
  });
});

describe('convert: day fields', () => {
  it('refuses OR for quartz and aws, and keeps it for the others', () => {
    expect(out('0 0 1 * 1', 'quartz', { dialect: 'vixie' })).toEqual({ code: 'days-or', span: [4, 9] });
    expect(out('0 0 1 * 1', 'aws', { dialect: 'vixie' })).toEqual({ code: 'days-or', span: [4, 9] });
    expect(out('0 0 1 * 1', 'github-actions', { dialect: 'vixie' })).toBe('0 0 1 * 1');
  });

  it('keeps vixie */2 AND only where the target reads it the same way', () => {
    expect(out('0 0 */2 * 1', 'kubernetes', { dialect: 'vixie' })).toEqual({ code: 'days-and', span: [4, 11] });
    expect(out('0 0 */2 * 1', 'github-actions', { dialect: 'vixie' })).toBe('0 0 */2 * 1');
  });

  it('writes kubernetes */2 so that vixie still reads OR', () => {
    expect(out('0 0 */2 * 1', 'vixie', { dialect: 'kubernetes' })).toBe('0 0 1-31/2 * 1');
  });

  it('recognises a restricted field that covers every day', () => {
    expect(out('0 0 1-31 * 1-5', 'quartz', { dialect: 'vixie' })).toBe('0 0 0 * * ?');
  });

  it('refuses L, W and # where the target lacks them', () => {
    expect(out('0 0 0 L * ?', 'vixie', { dialect: 'quartz' })).toEqual({ code: 'special-day', span: [6, 7] });
    expect(out('0 0 0 LW * ?', 'aws', { dialect: 'quartz' })).toEqual({ code: 'special-day', span: [6, 8] });
    expect(out('0 0 0 ? * 6#3', 'vixie', { dialect: 'quartz' })).toEqual({ code: 'special-day', span: [10, 13] });
  });

  it('carries L, W and # between quartz and aws', () => {
    expect(out('0 0 0 ? * 6#3', 'aws', { dialect: 'quartz' })).toBe('cron(0 0 ? * 6#3 *)');
    expect(out('cron(0 9 L * ? *)', 'quartz', { dialect: 'aws' })).toBe('0 0 9 L * ?');
    expect(out('cron(0 9 15W * ? *)', 'quartz', { dialect: 'aws' })).toBe('0 0 9 15W * ?');
  });

  it('refuses quartz AND of both day fields', () => {
    expect(out('0 0 0 1 * 2', 'vixie', { dialect: 'quartz' })).toEqual({ code: 'days-and', span: [6, 11] });
  });

  it('lets the other day field decide when vixie ORs in an empty one', () => {
    expect(out('0 0 1 * 5-3', 'kubernetes', { dialect: 'vixie' })).toBe('0 0 1 * *');
    expect(out('0 0 5-3 * 1', 'github-actions', { dialect: 'vixie' })).toBe('0 0 * * 1');
    expect(out('0 0 1 * 5-3', 'quartz', { dialect: 'vixie' })).toBe('0 0 0 1 * ?');
    expect(out('0 0 5-3 * 5-3', 'kubernetes', { dialect: 'vixie' })).toEqual({ code: 'never-runs', span: [4, 7] });
  });

  it('turns kubernetes ? into *', () => {
    expect(out('? ? ? ? ?', 'vixie', { dialect: 'kubernetes' })).toBe('* * * * *');
  });
});
