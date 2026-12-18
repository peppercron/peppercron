import fc from 'fast-check';
import type { Dialect } from '../../src/types';

/** Per-dialect expression arbitraries, shared by the run-time properties and the describe properties. */

/** One cron field over [min, max]: '*', a value, a range, or a step. */
function field(min: number, max: number): fc.Arbitrary<string> {
  const n = fc.integer({ min, max });
  return fc.oneof(
    fc.constant('*'),
    n.map(String),
    fc.tuple(n, n).map(([a, b]) => `${Math.min(a, b)}-${Math.max(a, b)}`),
    fc.integer({ min: 1, max: Math.max(1, max - min) }).map((step) => `*/${step}`),
    fc.tuple(n, n).map(([a, b]) => `${a},${b}`),
  );
}

/** Vixie writes Sunday as 0 or 7, so reversed ranges ending on Sunday are a real class (DERIVATION H3). */
const vixieDow = fc.oneof(
  field(0, 7),
  fc.integer({ min: 1, max: 7 }).map((n) => `${n}-0`),
  fc.tuple(fc.integer({ min: 1, max: 7 }), fc.integer({ min: 1, max: 7 })).map(([n, step]) => `${n}-0/${step}`),
  fc.integer({ min: 0, max: 6 }).map((n) => `${n}-7`),
);

export const vixieExpr = fc
  .tuple(field(0, 59), field(0, 23), field(1, 31), field(1, 12), vixieDow)
  .map((parts) => parts.join(' '));

const quartzDays = fc.oneof(
  field(1, 31).map((dom) => `${dom} MONTH ?`),
  fc.constantFrom('L', 'LW', '15W', 'L-2').map((dom) => `${dom} MONTH ?`),
  field(1, 7).map((dow) => `? MONTH ${dow}`),
  fc.constantFrom('6#3', '2#1', '6L', '1L').map((dow) => `? MONTH ${dow}`),
);

export const quartzExpr = fc
  .tuple(field(0, 59), field(0, 59), field(0, 23), quartzDays, field(1, 12))
  .map(([s, mi, h, days, month]) => `${s} ${mi} ${h} ${days.replace('MONTH', month)}`);

/** A value with a step, which cronie rejects and the other four dialects read as value-max/step. */
function stepped(min: number, max: number): fc.Arbitrary<string> {
  return fc
    .tuple(fc.integer({ min, max }), fc.integer({ min: 1, max: Math.max(1, max - min) }))
    .map(([a, step]) => `${a}/${step}`);
}

const robfigField = (min: number, max: number) => fc.oneof(field(min, max), stepped(min, max), fc.constant('?'));
export const kubernetesExpr = fc
  .tuple(robfigField(0, 59), robfigField(0, 23), robfigField(1, 31), robfigField(1, 12), robfigField(0, 6))
  .map((parts) => parts.join(' '));

const githubField = (min: number, max: number) => fc.oneof(field(min, max), stepped(min, max));
export const githubExpr = fc
  .tuple(githubField(0, 59), githubField(0, 23), githubField(1, 31), githubField(1, 12), githubField(0, 6))
  .map((parts) => parts.join(' '));

const awsDays = fc.oneof(
  field(1, 31).map((dom) => `${dom} MONTH ?`),
  fc.constantFrom('L', '15W', '1W', '31W').map((dom) => `${dom} MONTH ?`),
  field(1, 7).map((dow) => `? MONTH ${dow}`),
  fc.constantFrom('6L', '3#2', '1#5', 'L').map((dow) => `? MONTH ${dow}`),
);
export const awsExpr = fc
  .tuple(githubField(0, 59), githubField(0, 23), awsDays, field(1, 12), fc.constantFrom('*', '2025-2028', '2026', '2026/1'), fc.boolean())
  .map(([mi, h, days, month, year, wrap]) => {
    const fields = `${mi} ${h} ${days.replace('MONTH', month)} ${year}`;
    return wrap ? `cron(${fields})` : fields;
  });

/** Interval schedules, with the dialect that accepts each form. */
export const intervalCase: fc.Arbitrary<[Dialect, string]> = fc.oneof(
  fc.tuple(fc.integer({ min: 1, max: 72 }), fc.constantFrom('s', 'm', 'h')).map(([n, u]): [Dialect, string] => ['kubernetes', `@every ${n}${u}`]),
  fc.tuple(fc.integer({ min: 2, max: 90 }), fc.constantFrom('minutes', 'hours', 'days')).map(([n, u]): [Dialect, string] => ['aws', `rate(${n} ${u})`]),
);

/** `[a, b]` with `a > b + 1`: a range from `a` that wraps past `max` back round to `b`. */
const wrapEnds = (min: number, max: number) =>
  fc.tuple(fc.integer({ min: min + 2, max }), fc.integer({ min, max: max - 2 })).filter(([a, b]) => a > b + 1);

/** A wrapping range as Quartz and AWS write it (`22-2`), and as a vixie list of the same values (`22-23,0-2`). */
const wrapRange = (min: number, max: number) => wrapEnds(min, max).map(([a, b]) => `${a}-${b}`);
const wrapList = (min: number, max: number) => wrapEnds(min, max).map(([a, b]) => `${a}-${max},${min}-${b}`);

/** Fields that restrict the days, months or years, or leave them open, around a wrapping time field. */
const vixieDays = fc.constantFrom('* * *', '* * 1-5', '1 * *', '1-15 * *', '* 1 *', '* 3-6 *', '13 * 5', '* * 0');
const quartzOpenOrNarrow = fc.constantFrom('* * ?', '? * 2-6', '1 * ?', '* 1 ?', '* * ? 2027', '* * ? 2026-2028', '? * 1', 'L * ?');
const awsOpenOrNarrow = fc.constantFrom('* * ? *', '? * 2-6 *', '1 * ? *', '* 1 ? *', '* * ? 2027', '? * 1 2026-2027');
const someMinutes = fc.constantFrom('0', '*/15', '0,30', '*/20', '5', '10-20');

/** `nW` at both edges of the month, where the nearest weekday could otherwise fall in the next or previous month. */
const edgeW = fc.constantFrom(1, 2, 3, 27, 28, 29, 30, 31);

/**
 * Wrapping hour, minute and second ranges, and `nW` near the month's edges: the shapes whose sentences are
 * easiest to get wrong. Fed to the describe properties alongside the per-dialect expressions.
 */
export const describeEdgeCase: fc.Arbitrary<[Dialect, string]> = fc.oneof(
  fc.tuple(someMinutes, wrapRange(0, 23), quartzOpenOrNarrow)
    .map(([mi, h, rest]): [Dialect, string] => ['quartz', `0 ${mi} ${h} ${rest}`]),
  fc.tuple(someMinutes, wrapRange(0, 23), awsOpenOrNarrow)
    .map(([mi, h, rest]): [Dialect, string] => ['aws', `cron(${mi} ${h} ${rest})`]),
  fc.tuple(someMinutes, wrapList(0, 23), vixieDays)
    .map(([mi, h, rest]): [Dialect, string] => ['vixie', `${mi} ${h} ${rest}`]),
  fc.tuple(wrapList(0, 59), fc.constantFrom('*', '9', '9-17'), vixieDays)
    .map(([mi, h, rest]): [Dialect, string] => ['vixie', `${mi} ${h} ${rest}`]),
  fc.tuple(wrapRange(0, 59), fc.constantFrom('*', '0', '0-30', '*/5'), quartzOpenOrNarrow)
    .map(([s, mi, rest]): [Dialect, string] => ['quartz', `${s} ${mi} * ${rest}`]),
  fc.tuple(fc.constantFrom('0', '15'), wrapRange(0, 59), fc.constantFrom('*', '9-17', '22-2'), quartzOpenOrNarrow)
    .map(([s, mi, h, rest]): [Dialect, string] => ['quartz', `${s} ${mi} ${h} ${rest}`]),
  fc.tuple(edgeW, fc.constantFrom('*', '2', '1-6', '8'), fc.constantFrom('0 0', '30 9', '0 */6'))
    .map(([n, month, time]): [Dialect, string] => ['quartz', `0 ${time} ${n}W ${month} ?`]),
  fc.tuple(edgeW, fc.constantFrom('*', '2', '7-12'), fc.constantFrom('0 0', '15 12'))
    .map(([n, month, time]): [Dialect, string] => ['aws', `cron(${time} ${n}W ${month} ? *)`]),
);

/** Each dialect with its expression arbitrary. */
export const dialectCases: [Dialect, fc.Arbitrary<string>][] = [
  ['vixie', vixieExpr], ['kubernetes', kubernetesExpr], ['github-actions', githubExpr], ['quartz', quartzExpr], ['aws', awsExpr],
];
