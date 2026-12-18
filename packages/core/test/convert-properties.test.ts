import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { convert, next, parse } from '../src/index';
import type { Dialect } from '../src/types';
import { awsExpr, describeEdgeCase, dialectCases, intervalCase, quartzExpr } from './helpers/arbitraries';

const RUNS = 150;
const TARGETS: Dialect[] = ['vixie', 'kubernetes', 'github-actions', 'quartz', 'aws'];
const FROM = new Date('2026-01-01T00:00:00Z');

/** The next 40 run instants in UTC, as epoch milliseconds. */
function runs(expr: string, dialect: Dialect): number[] {
  // next() takes no dialect, so a string would be re-detected: parse in the named dialect first.
  const s = parse(expr, { dialect, timezone: 'UTC' });
  if (!s.ok) throw new Error(`${dialect} "${expr}": ${s.error.message}`);
  return next(s.value, { from: FROM, count: 40, anchor: FROM }).map((r) => r.at.getTime());
}

const MACROS: fc.Arbitrary<[Dialect, string]> = fc.tuple(
  fc.constantFrom<Dialect>('vixie', 'kubernetes'),
  fc.constantFrom('@yearly', '@annually', '@monthly', '@weekly', '@daily', '@midnight', '@hourly'),
);

/** Quartz with second 0 and AWS with every year: the shapes the five-field dialects can take, so exactness is tested. */
const quartzAtZero = quartzExpr.map((e): [Dialect, string] => ['quartz', `0${e.slice(e.indexOf(' '))}`]);
const awsAnyYear = awsExpr.map((e): [Dialect, string] => {
  const wrapped = e.startsWith('cron(');
  const fields = (wrapped ? e.slice(5, -1) : e).split(' ');
  fields[5] = '*';
  return ['aws', wrapped ? `cron(${fields.join(' ')})` : fields.join(' ')];
});

const sources: [string, fc.Arbitrary<[Dialect, string]>][] = [
  ...dialectCases.map(([d, exprs]): [string, fc.Arbitrary<[Dialect, string]>] => [d, exprs.map((e): [Dialect, string] => [d, e])]),
  ['quartz at second 0', quartzAtZero],
  ['aws in any year', awsAnyYear],
  ['edge shapes', describeEdgeCase],
  ['intervals', intervalCase],
  ['macros', MACROS],
];

const combos = sources.flatMap(([name, exprs]) => TARGETS.map((to) => ({ name, exprs, to })));

describe('convert properties', () => {
  it.each(combos)('$name to $to: exact, reversible, and never unverified', ({ exprs, to }) => {
    fc.assert(
      fc.property(exprs, ([from, expr]) => {
        const r = convert(expr, to, { dialect: from });
        if (!r.ok) {
          expect(r.error.code, `${from} "${expr}" -> ${to}: ${r.error.message}`).not.toBe('unverified');
          return;
        }
        const there = r.value.expression;
        expect(runs(there, to), `${from} "${expr}" -> ${to} "${there}"`).toEqual(runs(expr, from));

        const back = convert(there, from, { dialect: to });
        expect(back.ok, `${to} "${there}" -> ${from}: ${back.ok ? '' : back.error.message}`).toBe(true);
        if (back.ok) expect(runs(back.value.expression, from)).toEqual(runs(expr, from));
      }),
      { numRuns: RUNS },
    );
  });
});
