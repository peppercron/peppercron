import { describe, expect, it } from 'vitest';
import { writeField } from '../src/convert/write';
import { getDialect, type DialectSpec } from '../src/dialects';
import { parse } from '../src/index';
import type { Dialect, Field } from '../src/types';

const spec = (id: Dialect): DialectSpec => getDialect(id)!;

function dowOf(expr: string, dialect: Dialect): Field {
  const s = parse(expr, { dialect });
  if (!s.ok) throw new Error(s.error.message);
  return s.value.fields.find((f) => f.name === 'dayOfWeek')!;
}

const dowSpec = (id: Dialect) => spec(id).fields.find((f) => f.name === 'dayOfWeek')!;

describe('writeField', () => {
  it('keeps the days of vixie 5-7 (Fri-Sun) in quartz numbering', () => {
    const f = writeField(dowOf('0 0 * * 5-7', 'vixie'), dowSpec('quartz'), spec('quartz'));
    expect(f?.values).toEqual([0, 5, 6]);
  });

  it('keeps day names as names', () => {
    expect(writeField(dowOf('0 0 * * MON-FRI', 'vixie'), dowSpec('quartz'), spec('quartz'))?.raw).toBe('MON-FRI');
  });

  it('renumbers day numbers', () => {
    expect(writeField(dowOf('0 0 * * 1-5', 'vixie'), dowSpec('aws'), spec('aws'))?.raw).toBe('2-6');
  });

  it('writes a wrapped quartz range as a list where the target rejects wrapping', () => {
    const f = writeField(dowOf('0 0 0 ? * 6-1', 'quartz'), dowSpec('kubernetes'), spec('kubernetes'));
    expect(f?.values).toEqual([0, 5, 6]);
    expect(f?.raw).not.toContain('6-1');
  });

  it('writes */n without a leading star when asked to', () => {
    const s = parse('0 0 */2 * 1', { dialect: 'kubernetes' });
    if (!s.ok) throw new Error('parse');
    const dom = s.value.fields[2];
    const f = writeField(dom, spec('vixie').fields[2], spec('vixie'), { avoidStar: true });
    expect(f?.raw).toBe('1-31/2');
    expect(f?.star).toBe(false);
  });
});
