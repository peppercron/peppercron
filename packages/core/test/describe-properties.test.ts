import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { describe as describeSchedule, next } from '../src/index';
import type { Dialect, Locale } from '../src/types';
import { describeEdgeCase, dialectCases, intervalCase } from './helpers/arbitraries';

const RUNS = 150;

const LOCALES: Locale[] = ['en', 'fr', 'en-x-piglatin'];

const calendarSources: [string, fc.Arbitrary<[Dialect, string]>][] = [
  ...dialectCases.map(([dialect, exprs]): [string, fc.Arbitrary<[Dialect, string]>] =>
    [dialect, exprs.map((expr): [Dialect, string] => [dialect, expr])]),
  ['wrapping ranges and nW at the month edges', describeEdgeCase],
];

/** Every dialect's calendar expressions, the edge shapes, plus `@every` (kubernetes) and `rate(` (aws) intervals. */
const sources: [string, fc.Arbitrary<[Dialect, string]>][] = [...calendarSources, ['interval', intervalCase]];

const combinations = sources.flatMap(([name, exprs]) =>
  LOCALES.flatMap((locale) =>
    [false, true].flatMap((verbose) =>
      [false, true].map((use24h) => ({ name, exprs, locale, verbose, use24h })))));

describe('describe properties', () => {
  it.each(combinations)('$name, $locale, verbose $verbose, use24h $use24h', ({ exprs, locale, verbose, use24h }) => {
    fc.assert(
      fc.property(exprs, ([dialect, expr]) => {
        const r = describeSchedule(expr, { dialect, locale, verbose, use24h });
        expect(r.ok).toBe(true);
        if (r.ok) {
          expect(r.value.locale).toBe(locale);
          expect(r.value.parts.map((p) => p.text).join('')).toBe(r.value.text);
          for (const p of r.value.parts) {
            expect(p.text.length).toBeGreaterThan(0);
            if (p.span) {
              expect(p.span[0]).toBeGreaterThanOrEqual(0);
              expect(p.span[1]).toBeLessThanOrEqual(expr.length);
              expect(p.span[0]).toBeLessThan(p.span[1]);
            }
          }
          expect(r.value.text).not.toMatch(/undefined|NaN|null|\[object/);
          for (let i = 1; i < r.value.parts.length; i++) expect(r.value.parts[i].span).not.toEqual(r.value.parts[i - 1].span);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('never throws, for any input and any options', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), (x, opts) => {
        expect(() => describeSchedule(x as never)).not.toThrow();
        expect(() => describeSchedule(x as never, opts as never)).not.toThrow();
      }),
      { numRuns: 500 },
    );
  });
});

/** Seconds since midnight of a 24-hour English clock time ("09:30", "21:15:30", "midnight", "noon"). */
function secondsOf(clock: string): number {
  if (clock === 'midnight') return 0;
  if (clock === 'noon') return 12 * 3600;
  const [h, m, s = 0] = clock.split(':').map(Number);
  return h * 3600 + m * 60 + s;
}

const DAY = 86400;
const CLOCK = '(midnight|noon|\\d\\d:\\d\\d(?::\\d\\d)?)';
const HOUR_WINDOW = new RegExp(`\\bfrom ${CLOCK} to ${CLOCK}\\b`);

/** The runs of an expression in UTC from `from` until `days` later, at most 1000 of them, as whole seconds. */
function runSeconds(dialect: Dialect, expr: string, from: Date, days: number): number[] {
  const until = new Date(from.getTime() + days * DAY * 1000);
  return next(expr, { dialect, timezone: 'UTC', from, until, count: 1000, inclusive: true } as never)
    .map((r) => r.at.getTime() / 1000);
}

/** The weekday (Monday to Friday) nearest day `n`, among the days of month `m` of year `y` only. */
function nearestWithinMonth(y: number, m: number, n: number): number | null {
  const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  if (n > dim) return null;
  let best: number | null = null;
  for (let d = 1; d <= dim; d++) {
    const wd = new Date(Date.UTC(y, m, d)).getUTCDay();
    if (wd !== 0 && wd !== 6 && (best === null || Math.abs(d - n) < Math.abs(best - n))) best = d;
  }
  return best;
}

/** The weekday nearest day `n` of month `m`, on the calendar, even when it falls in the previous or next month. */
function nearestOnCalendar(y: number, m: number, n: number): string {
  const at = new Date(Date.UTC(y, m, n));
  const wd = at.getUTCDay();
  const shift = wd === 6 ? -1 : wd === 0 ? 1 : 0;
  return new Date(at.getTime() + shift * DAY * 1000).toISOString().slice(0, 10);
}

/** Truth, not just shape: what a sentence says about when a schedule runs is what next() does. */
describe('describe tells the truth', () => {
  // A Saturday that is also the 1st of a month, so `1W` and weekday windows are tested from their awkward edge.
  const FROM = new Date(Date.UTC(2026, 7, 1));

  it.each(calendarSources)('every run in "from A to B" falls in a window that starts on a day it runs: %s', (_name, exprs) => {
    fc.assert(
      fc.property(exprs, ([dialect, expr]) => {
        const r = describeSchedule(expr, { dialect, locale: 'en', use24h: true, verbose: true, timezone: 'UTC' });
        const window = r.ok ? HOUR_WINDOW.exec(r.value.text) : null;
        if (!window) return;
        const a = secondsOf(window[1]);
        const b = secondsOf(window[2]);
        const runs = runSeconds(dialect, expr, FROM, 14);
        const all = new Set(runs);
        const origin = FROM.getTime() / 1000;
        for (const t of runs) {
          const tod = ((t % DAY) + DAY) % DAY;
          const midnight = t - tod;
          // A window from A to B, wrapping past midnight when A is later than B; it opens at A on the day it starts.
          const inside = a <= b ? tod >= a && tod <= b : tod >= a || tod <= b;
          expect(inside, `${expr}: run at ${new Date(t * 1000).toISOString()} outside "${window[0]}"`).toBe(true);
          const opens = (a <= b || tod >= a ? midnight : midnight - DAY) + a;
          if (opens >= origin) {
            expect(all.has(opens), `${expr} ("${r.ok && r.value.text}"): the window holding ${new Date(t * 1000).toISOString()} did not open with a run at ${new Date(opens * 1000).toISOString()}`).toBe(true);
          }
        }
      }),
      { numRuns: RUNS },
    );
  });

  it.each(calendarSources)('every run of a nearest-weekday sentence is on the weekday it names: %s', (_name, exprs) => {
    fc.assert(
      fc.property(exprs, ([dialect, expr]) => {
        const r = describeSchedule(expr, { dialect, locale: 'en', timezone: 'UTC' });
        if (!r.ok) return;
        const text = r.value.text;
        const nearest = /weekday nearest the (\d+)(?:st|nd|rd|th)(, within the month)?/.exec(text);
        const first = /first weekday of the month/.test(text);
        if ((!nearest && !first) || / or /.test(text)) return;
        for (const t of runSeconds(dialect, expr, new Date(Date.UTC(2026, 0, 1)), 3 * 366)) {
          const at = new Date(t * 1000);
          const [y, m, d] = [at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()];
          const date = at.toISOString().slice(0, 10);
          if (first) expect(d, `${expr}: ${date} is not the first weekday of its month`).toBe(nearestWithinMonth(y, m, 1));
          else if (nearest?.[2]) expect(d, `${expr}: ${date}`).toBe(nearestWithinMonth(y, m, Number(nearest[1])));
          else expect(date, `${expr}: "${text}"`).toBe(nearestOnCalendar(y, m, Number(nearest![1])));
        }
      }),
      { numRuns: RUNS },
    );
  });
});
