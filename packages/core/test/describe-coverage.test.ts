import { describe, expect, it } from 'vitest';
import { parse } from '../src/index';
import type { DescribeOptions, Dialect, Schedule, TermBody } from '../src/types';
import { readJson } from './helpers/corpus';

interface DescribeCase {
  id: string;
  input: string;
  options?: DescribeOptions;
  expect?: unknown;
  expectError?: unknown;
}

const DIALECTS: Dialect[] = ['vixie', 'kubernetes', 'github-actions', 'quartz', 'aws'];
const MACROS = ['@yearly', '@annually', '@monthly', '@weekly', '@daily', '@midnight', '@hourly', '@reboot'];
/** The special term kinds, `last` split by whether it has an offset (`L` against `L-3`). */
const TERMS = ['last', 'last-offset', 'lastWeekday', 'nearestWeekday', 'lastDow', 'nthDow', 'unspecified'];

const termKey = (t: TermBody): string | null => {
  if (t.kind === 'last') return t.offset === 0 ? 'last' : 'last-offset';
  return t.kind === 'any' || t.kind === 'range' ? null : t.kind;
};

/** What a corpus file exercises, read from what its inputs parse to rather than from how they are spelled. */
function coverage(cases: DescribeCase[]) {
  const dialects = new Set<string>();
  const terms = new Set<string>();
  const macros = new Set<string>();
  const intervals = new Set<string>();
  const unparsed: string[] = [];
  for (const c of cases.filter((x) => x.expect)) {
    const r = parse(c.input, { dialect: c.options?.dialect, timezone: c.options?.timezone });
    if (!r.ok) {
      unparsed.push(c.id);
      continue;
    }
    const s: Schedule = r.value;
    dialects.add(s.dialect);
    if (s.macro) macros.add(s.macro);
    if (s.interval) intervals.add(s.interval.raw.startsWith('rate(') ? 'rate(' : '@every');
    for (const f of s.fields) for (const t of f.terms) {
      const key = termKey(t);
      if (key) terms.add(key);
    }
  }
  return {
    unparsed,
    dialects: [...dialects].sort(),
    terms: [...terms].sort(),
    macros: [...macros].sort(),
    intervals: [...intervals].sort(),
    verbose: cases.some((c) => c.expect && c.options?.verbose === true),
    use24h: cases.some((c) => c.expect && c.options?.use24h === true),
    expectError: cases.some((c) => c.expectError),
  };
}

const sorted = (xs: string[]) => [...xs].sort();

for (const file of ['en.json', 'fr.json', 'en-x-piglatin.json']) {
  describe(`describe corpus coverage: ${file}`, () => {
    const c = coverage(readJson<DescribeCase[]>(`cases/describe/${file}`));

    it('every expected case parses', () => expect(c.unparsed).toEqual([]));
    it('covers all five dialects', () => expect(c.dialects).toEqual(sorted(DIALECTS)));
    it('covers every special term', () => expect(c.terms).toEqual(sorted(TERMS)));
    it('covers every macro', () => expect(c.macros).toEqual(sorted(MACROS)));
    it('covers both interval forms', () => expect(c.intervals).toEqual(['@every', 'rate(']));
    it('has a verbose case', () => expect(c.verbose).toBe(true));
    it('has a use24h case', () => expect(c.use24h).toBe(true));
    if (file === 'en.json') it('has an expectError case', () => expect(c.expectError).toBe(true));
  });
}
