import { getDialect } from '../dialects';
import { goDuration } from '../parse/interval';
import type { DescriptionPart, Field, FieldName, Schedule, Span } from '../types';
import type { Clock } from './clock';

export type Pattern =
  | { kind: 'all' }
  | { kind: 'single'; value: number }
  | { kind: 'range'; from: number; to: number }    // a contiguous run of >= 2 values; from > to when it wraps past max
  | { kind: 'step'; n: number; divides: boolean }  // exactly min, min+n, ... (every multiple <= max), n >= 2
  | { kind: 'list'; values: number[] };            // anything else, ascending

/** Classify an ascending, de-duplicated value set against the field's range, deciding the phrasing once. */
export function pattern(values: number[], min: number, max: number, steps: boolean): Pattern {
  if (values.length === max - min + 1) return { kind: 'all' };
  if (values.length === 1) return { kind: 'single', value: values[0] };

  const breaks: number[] = [];
  for (let i = 1; i < values.length; i++) if (values[i] !== values[i - 1] + 1) breaks.push(i);
  if (breaks.length === 0) return { kind: 'range', from: values[0], to: values[values.length - 1] };
  if (breaks.length === 1 && values[0] === min && values[values.length - 1] === max) {
    return { kind: 'range', from: values[breaks[0]], to: values[breaks[0] - 1] };
  }

  if (steps && values[0] === min) {
    const n = values[1] - values[0];
    const regular = n >= 2 && values.every((v, i) => v === min + i * n);
    if (regular && values[values.length - 1] + n > max) {
      return { kind: 'step', n, divides: (max - min + 1) % n === 0 };
    }
  }
  return { kind: 'list', values };
}

export type Unit = 'second' | 'minute' | 'hour';
export type Time =
  | { kind: 'times'; times: Clock[]; span: Span }
  | {
      kind: 'cadence';
      every: { unit: Unit; n: number; divides: boolean; span: Span | null };
      at: { unit: 'second' | 'minute'; pattern: Pattern; second: number; span: Span } | null;
      minute: { pattern: Pattern; span: Span } | null;
      hour: { pattern: Pattern; first: Clock; last: Clock; span: Span } | null;
    };

export type DayItem =
  | { kind: 'dom'; pattern: Pattern }
  | { kind: 'dow'; pattern: Pattern; named?: 'weekdays' | 'weekends' }
  | { kind: 'last'; offset: number }
  | { kind: 'lastWeekday' }
  | { kind: 'firstWeekday' }                                       // `1W`: the matcher never leaves the month, so the month's first weekday
  | { kind: 'nearestWeekday'; day: number; withinMonth: boolean }  // withinMonth: the nearest weekday could be in the next month, but never is
  | { kind: 'lastDow'; dow: number }
  | { kind: 'nthDow'; dow: number; n: number };
export interface DayField { items: DayItem[]; span: Span }
export type Days =
  | { kind: 'every' }
  | { kind: 'dom'; dom: DayField }
  | { kind: 'dow'; dow: DayField }
  | { kind: 'either'; dom: DayField; dow: DayField }
  | { kind: 'both'; dom: DayField; dow: DayField }
  | { kind: 'date'; month: number; day: number; span: Span };

export type IntervalUnit = 'nanosecond' | 'microsecond' | 'millisecond' | 'second' | 'minute' | 'hour' | 'day';
export type Meaning =
  | { kind: 'startup'; span: Span }
  | { kind: 'never'; span: Span }                                  // a field that matches nothing; span: the first such field
  | { kind: 'interval'; amounts: { value: number; unit: IntervalUnit }[]; span: Span }
  | {
      kind: 'calendar';
      time: Time;
      days: Days;
      months: { pattern: Pattern; span: Span } | null;           // null when '*' or consumed by a 'date'
      years: { pattern: Pattern; wide: boolean; span: Span } | null; // null when the dialect/expression has no year field
      seconds: boolean;                                            // the dialect has a seconds field
    };

export interface RenderContext { use24h: boolean; verbose: boolean; timezone: string }
export type Renderer = (m: Meaning, ctx: RenderContext) => DescriptionPart[];

/** The most clock times that are still listed one by one rather than described as a frequency. */
const MAX_LISTED_TIMES = 6;

type Cadence = Extract<Time, { kind: 'cadence' }>;
interface TimeField { unit: Unit; f: Field; p: Pattern }

/**
 * A schedule that is not fixed-time, as a frequency: the finest field that is not a single value gives it,
 * finer single values say where in each period it runs, and coarser restricted fields narrow it.
 * `fields` runs fine to coarse: [second?, minute, hour].
 */
function cadenceOf(fields: TimeField[]): Cadence {
  const i = fields.findIndex((x) => x.p.kind !== 'single');
  const F = fields[i];
  const second = fields[0].unit === 'second' ? fields[0] : null;
  const minute = fields[fields.length - 2];
  // Only read where the second field is finer than F, so a single value.
  const s0 = second ? second.f.values[0] : 0;
  // An 'at' phrase covers every field from the first time field up to the one it ends on.
  const spanTo = (x: TimeField): Span => [fields[0].f.span[0], x.f.span[1]];

  // `every` from a field that is all or a step: "Every minute", "Every 2 hours".
  const everyOf = (x: TimeField): Cadence['every'] => {
    const step = x.p.kind === 'step' ? x.p : null;
    return { unit: x.unit, n: step ? step.n : 1, divides: step ? step.divides : true, span: step ? x.f.span : null };
  };
  const isEvery = (x: TimeField): boolean => x.p.kind === 'all' || x.p.kind === 'step';

  let every: Cadence['every'];
  let at: Cadence['at'] = null;
  // The field whose own pattern became `every`, so it does not narrow it again.
  let own: Unit | null = null;
  if (isEvery(F)) {
    every = everyOf(F);
    own = F.unit;
    if (F.unit === 'minute' && second && s0 !== 0) at = { unit: 'second', pattern: second.p, second: 0, span: second.f.span };
  } else if (F.unit === 'hour') {
    every = { unit: 'hour', n: 1, divides: true, span: null };
  } else {
    // A range or list runs once per period of the next coarser field; when that field is all or a step,
    // it is the frequency ("Every 2 hours at minutes 10 to 20 past"), otherwise a plain "every hour/minute" it narrows.
    const coarser = fields[i + 1];
    if (isEvery(coarser)) {
      every = everyOf(coarser);
      own = coarser.unit;
    } else {
      every = { unit: coarser.unit, n: 1, divides: true, span: null };
    }
    at = { unit: F.unit, pattern: F.p, second: F.unit === 'minute' ? s0 : 0, span: spanTo(F) };
  }
  // Hourly cadences always say where in the hour they run, so minute 0 reads "on the hour".
  if (F.unit === 'hour') at = { unit: 'minute', pattern: minute.p, second: s0, span: spanTo(minute) };

  let minuteNarrowing: Cadence['minute'] = null;
  let hourNarrowing: Cadence['hour'] = null;
  // Coarser fields narrow; so does an hour range or list that is F itself, since `every` is then a plain "every hour".
  for (const x of fields.slice(F.unit === 'hour' ? i : i + 1)) {
    if (x.p.kind === 'all' || x.unit === own) continue;
    if (x.unit === 'minute') minuteNarrowing = { pattern: x.p, span: x.f.span };
    if (x.unit === 'hour') {
      const hs = x.f.values;
      const [h1, h2] = x.p.kind === 'range' ? [x.p.from, x.p.to] : [hs[0], hs[hs.length - 1]];
      const ms = minute.f.values;
      const ss = second ? second.f.values : [0];
      hourNarrowing = {
        pattern: x.p,
        first: { h: h1, m: ms[0], s: ss[0] },
        last: { h: h2, m: ms[ms.length - 1], s: ss[ss.length - 1] },
        span: x.f.span,
      };
    }
  }
  return { kind: 'cadence', every, at, minute: minuteNarrowing, hour: hourNarrowing };
}

/**
 * A wrapping range reads naturally for days of the week and months only; elsewhere it is listed. (An hour range
 * that wraps past midnight still reads straight through when every day runs: see `hoursMayWrap` in `meaningOf`.)
 */
function noWrap(p: Pattern, values: number[]): Pattern {
  return p.kind === 'range' && p.from > p.to ? { kind: 'list', values } : p;
}

const sameValues = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** A day field's items: its plain values as one item, then each special term, in the order written. */
function dayField(f: Field, side: 'dom' | 'dow', min: number, max: number): DayField {
  const items: DayItem[] = [];
  if (f.values.length > 0) {
    const p = pattern(f.values, min, max, false);
    if (side === 'dom') items.push({ kind: 'dom', pattern: noWrap(p, f.values) });
    else if (sameValues(f.values, [1, 2, 3, 4, 5])) items.push({ kind: 'dow', pattern: p, named: 'weekdays' });
    else if (sameValues(f.values, [0, 6])) items.push({ kind: 'dow', pattern: p, named: 'weekends' });
    else items.push({ kind: 'dow', pattern: p });
  }
  for (const t of f.terms) {
    if (t.kind === 'last') items.push({ kind: 'last', offset: t.offset });
    else if (t.kind === 'lastWeekday') items.push({ kind: 'lastWeekday' });
    // The matcher keeps `nW` inside its month: `1W` on a Saturday the 1st runs on Monday the 3rd, and from the 28th
    // on, a nearest weekday that would be in the next month (`30W` on Sunday the 30th of April) is the Friday before.
    else if (t.kind === 'nearestWeekday') {
      items.push(t.day === 1 ? { kind: 'firstWeekday' } : { kind: 'nearestWeekday', day: t.day, withinMonth: t.day >= 28 });
    }
    else if (t.kind === 'lastDow') items.push({ kind: 'lastDow', dow: t.dow });
    else if (t.kind === 'nthDow') items.push({ kind: 'nthDow', dow: t.dow, n: t.n });
  }
  return { items, span: f.span };
}

const GO_UNITS: Record<string, IntervalUnit> = {
  ns: 'nanosecond', us: 'microsecond', 'µs': 'microsecond', 'μs': 'microsecond', ms: 'millisecond',
  s: 'second', m: 'minute', h: 'hour',
};
const RATE_UNITS: Record<string, IntervalUnit> = {
  minute: 'minute', minutes: 'minute', hour: 'hour', hours: 'hour', day: 'day', days: 'day',
};

/**
 * The amounts of an interval, read from the text as written: Go's `@every 1h30m` (also `1.5h`, `+1h`)
 * or EventBridge's `rate(5 minutes)`. The runtime truncates an `@every` to whole seconds, with a floor of one,
 * so the written amounts are only used when the duration is exactly a positive whole number of seconds (a zero
 * amount left out); otherwise the whole seconds it really runs at (`seconds`) are described, such as
 * "Every second" for `@every 100ms`.
 */
function intervalAmounts(raw: string, seconds: number): { value: number; unit: IntervalUnit }[] {
  const rate = /^rate\(\s*(\d+)\s+(\S+)\s*\)$/.exec(raw);
  if (rate) {
    if (!Object.prototype.hasOwnProperty.call(RATE_UNITS, rate[2])) throw new Error('unknown rate unit');
    return [{ value: Number(rate[1]), unit: RATE_UNITS[rate[2]] }];
  }
  const every = /^@every\s+(\S+)$/.exec(raw);
  const duration = every && goDuration(every[1]);
  if (!duration) throw new Error('unreadable interval');
  const amounts = duration.terms.filter((t) => t.value > 0).map((t) => ({ value: t.value, unit: GO_UNITS[t.unit] }));
  const exact = duration.ns >= 1e9 && duration.ns % 1e9 === 0 && !amounts.some((a) => String(a.value).includes('e'));
  if (exact) return amounts;
  // The seconds it runs at, in the largest of hours, minutes and seconds that divides them exactly.
  if (seconds % 3600 === 0) return [{ value: seconds / 3600, unit: 'hour' }];
  return seconds % 60 === 0 ? [{ value: seconds / 60, unit: 'minute' }] : [{ value: seconds, unit: 'second' }];
}

/** Throws on a malformed schedule; `describe` then describes the schedule its source parses to, or reports the parse error. */
export function meaningOf(s: Schedule): Meaning {
  const spec = getDialect(s.dialect);
  if (!spec) throw new Error(`unknown dialect ${String(s.dialect)}`);
  if (s.interval) return { kind: 'interval', amounts: intervalAmounts(s.interval.raw, s.interval.seconds), span: s.interval.span };
  if (s.macro === '@reboot') {
    const at = s.source.indexOf(s.macro);
    return { kind: 'startup', span: [Math.max(at, 0), Math.max(at, 0) + s.macro.length] };
  }
  const field = (name: FieldName): Field | undefined => s.fields.find((f) => f.name === name);
  const required = (name: FieldName): Field => {
    const f = field(name);
    if (!f) throw new Error(`no ${name} field`);
    return f;
  };
  // Day of week is canonical 0-6 whatever the dialect numbers it; every other field uses the dialect's range.
  const rangeOf = (name: FieldName): { min: number; max: number } => {
    const range = name === 'dayOfWeek' ? { min: 0, max: 6 } : spec.fields.find((x) => x.name === name);
    if (!range) throw new Error(`no ${name} range`);
    return range;
  };
  const full = (f: Field) => {
    const { min, max } = rangeOf(f.name);
    return f.values.length === max - min + 1;
  };
  const unspecified = (f: Field) => f.terms.some((t) => t.kind === 'unspecified');
  // A field with no values and no special terms (vixie's empty wrapping range, `5-1`) never matches.
  const none = (f: Field) => f.values.length === 0 && f.terms.every((t) => t.kind === 'any' || t.kind === 'range');

  const second = field('second');
  const minute = required('minute');
  const hour = required('hour');
  const dom = required('dayOfMonth');
  const month = required('month');
  const dow = required('dayOfWeek');
  const year = field('year');

  // Days, decided exactly as the matcher decides them (matcher.ts DOM_DOW): '?' always matches and counts as a star.
  const domOpen = unspecified(dom) || full(dom);
  const dowOpen = unspecified(dow) || full(dow);
  const star = (f: Field) => f.star || unspecified(f);
  const domField = () => dayField(dom, 'dom', rangeOf('dayOfMonth').min, rangeOf('dayOfMonth').max);
  const dowField = () => dayField(dow, 'dow', 0, 6);
  const decideDays = (): Days | { kind: 'never'; field: Field } => {
    if (domOpen && dowOpen) return { kind: 'every' };
    if (spec.domDow === 'or' && !star(dom) && !star(dow)) {
      // OR: a side that matches every day makes every day match; a side that matches nothing drops out.
      if (full(dom) || full(dow)) return { kind: 'every' };
      if (none(dom)) return none(dow) ? { kind: 'never', field: dom } : { kind: 'dow', dow: dowField() };
      if (none(dow)) return { kind: 'dom', dom: domField() };
      return { kind: 'either', dom: domField(), dow: dowField() };
    }
    // AND: a side that matches nothing matches no day.
    if (none(dom)) return { kind: 'never', field: dom };
    if (none(dow)) return { kind: 'never', field: dow };
    if (dowOpen) return { kind: 'dom', dom: domField() };
    if (domOpen) return { kind: 'dow', dow: dowField() };
    return { kind: 'both', dom: domField(), dow: dowField() };
  };
  const decided = decideDays();

  const empty = [second, minute, hour, month, year].filter((f): f is Field => !!f && none(f));
  if (decided.kind === 'never' || empty.length > 0) {
    if (decided.kind === 'never') empty.push(decided.field);
    const first = empty.reduce((a, b) => (b.span[0] < a.span[0] ? b : a));
    return { kind: 'never', span: first.span };
  }
  let days: Days = decided;

  // An hour range that wraps past midnight ("from 10:00 PM to 2:30 AM") is true only when every day runs; otherwise
  // a window could start on a day that does not run and end on one that does, so the hours are listed instead.
  const yearOpen = !year || pattern(year.values, rangeOf('year').min, rangeOf('year').max, false).kind === 'all';
  const hoursMayWrap = days.kind === 'every' && full(month) && yearOpen;

  let time: Time;
  if ((!second || second.values.length === 1) && minute.values.length * hour.values.length <= MAX_LISTED_TIMES) {
    const s0 = second ? second.values[0] : 0;
    const times: Clock[] = [];
    for (const h of hour.values) for (const m of minute.values) times.push({ h, m, s: s0 });
    time = { kind: 'times', times, span: [(second ?? minute).span[0], hour.span[1]] };
  } else {
    // A second or minute range never wraps: `0-10,50-59` is listed, not read as "50 to 10".
    const timeField = (f: Field, unit: Unit): TimeField => {
      const { min, max } = rangeOf(f.name);
      const p = pattern(f.values, min, max, true);
      return { unit, f, p: unit === 'hour' && hoursMayWrap ? p : noWrap(p, f.values) };
    };
    time = cadenceOf([
      ...(second ? [timeField(second, 'second')] : []),
      timeField(minute, 'minute'),
      timeField(hour, 'hour'),
    ]);
  }

  let months: Extract<Meaning, { kind: 'calendar' }>['months'] = full(month)
    ? null
    : { pattern: pattern(month.values, rangeOf('month').min, rangeOf('month').max, false), span: month.span };
  if (days.kind === 'dom' && days.dom.items.length === 1 && month.values.length === 1) {
    const item = days.dom.items[0];
    if (item.kind === 'dom' && item.pattern.kind === 'single') {
      days = { kind: 'date', month: month.values[0], day: item.pattern.value, span: [dom.span[0], month.span[1]] };
      months = null;
    }
  }

  let years: Extract<Meaning, { kind: 'calendar' }>['years'] = null;
  if (year) {
    const { min, max } = rangeOf('year');
    const p = pattern(year.values, min, max, false);
    years = { pattern: noWrap(p, year.values), wide: p.kind === 'all', span: year.span };
  }

  return { kind: 'calendar', time, days, months, years, seconds: !!second };
}
