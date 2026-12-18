import type { DescriptionPart, Span } from '../types';
import { clock12, hour12, pad, type Clock } from './clock';
import type { DayField, DayItem, Meaning, Pattern, RenderContext, Unit } from './meaning';
import {
  type Amounts, type Cadence, type Calendar, dowValues, list as listWith, listed, numbers as numbersWith, plainDom,
} from './render-shared';

function clockText(c: Clock, showSeconds: boolean, ctx: RenderContext): string {
  if (c.m === 0 && c.s === 0 && c.h === 0) return 'midnight';
  if (c.m === 0 && c.s === 0 && c.h === 12) return 'noon';
  if (ctx.use24h) return `${pad(c.h)}:${pad(c.m)}${showSeconds ? `:${pad(c.s)}` : ''}`;
  return clock12(c, showSeconds);
}

/** An hour on its own, as in "the 9 AM hour": no minutes on the 12-hour clock, `09:00` on the 24-hour one. */
const hourText = (h: number, ctx: RenderContext) => (ctx.use24h ? `${pad(h)}:00` : hour12(h));

/** "A", "A and B", "A, B and C"; or with "or". */
const list = (items: string[], and = 'and') => listWith(items, and);

/** The numbers a second or minute pattern stands for: "5", "10 to 20", "5, 20 and 35". */
const numbers = (p: Pattern) => numbersWith(p, 'to', 'and');

const plural = (n: number, unit: string) => (n === 1 ? unit : `${unit}s`);

/** Where a non-dividing step restarts its count. */
const RESTART: Record<Unit, string> = { second: 'the top of each minute', minute: 'the top of each hour', hour: 'midnight' };

/** The separator before the 'at' phrase, and the phrase. */
function atPhrase(at: NonNullable<Cadence['at']>): [string, string] {
  const p = at.pattern;
  if (p.kind === 'single') {
    if (at.unit === 'second') return [' ', `at ${p.value} ${plural(p.value, 'second')} past`];
    if (at.second !== 0) return [' ', `at ${p.value}:${pad(at.second)} past`];
    return p.value === 0 ? [', ', 'on the hour'] : [' ', `at ${p.value} ${plural(p.value, 'minute')} past`];
  }
  if (at.unit === 'minute' && at.second !== 0) {
    return [' ', `at ${at.second} ${plural(at.second, 'second')} past minutes ${numbers(p)}`];
  }
  return [' ', `at ${at.unit}s ${numbers(p)} past`];
}

function cadenceParts(t: Cadence, seconds: boolean, ctx: RenderContext): DescriptionPart[] {
  const parts: DescriptionPart[] = [];
  const add = (separator: string, text: string, span: Span | null) => {
    if (parts.length > 0) parts.push({ text: separator, span: null });
    parts.push({ text, span });
  };
  const { every, at, minute, hour } = t;

  add('', every.n === 1 ? `Every ${every.unit}` : `Every ${every.n} ${every.unit}s`, every.span);
  if (at) add(...atPhrase(at), at.span);
  if (!every.divides) add(', ', `counting from ${RESTART[every.unit]}`, every.span);

  if (minute) {
    const p = minute.pattern;
    if (p.kind === 'step') {
      add(', ', `every ${p.n} minutes`, minute.span);
      if (!p.divides) add(', ', `counting from ${RESTART.minute}`, minute.span);
    } else {
      add(' ', `during ${p.kind === 'single' ? 'minute' : 'minutes'} ${numbers(p)}`, minute.span);
      if (!hour) add(' ', 'of every hour', null);
    }
  }

  if (hour) {
    const p = hour.pattern;
    if (p.kind === 'step') {
      add(', ', `every ${p.n} hours`, hour.span);
      if (!p.divides) add(', ', `counting from ${RESTART.hour}`, hour.span);
    } else {
      // A comma once anything follows the frequency: "Every 15 minutes from …" but "Every hour, on the hour, from …".
      const separator = parts.length > 1 ? ', ' : ' ';
      const show = (c: Clock) => clockText(c, c.s !== 0 || (ctx.verbose && seconds), ctx);
      add(separator, p.kind === 'list'
        ? `during the ${list(p.values.map((h) => hourText(h, ctx)))} hours`
        : `from ${show(hour.first)} to ${show(hour.last)}`, hour.span);
    }
  }
  return parts;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const NTH = ['first', 'second', 'third', 'fourth', 'fifth'];

/** 1st 2nd 3rd 4th … 11th 12th 13th … 21st 22nd 23rd … 31st. */
function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${(!teen && ['th', 'st', 'nd', 'rd'][n % 10]) || 'th'}`;
}

/** "in January", "from March to June", "in January, April, July and October" (and the same shape for years). */
function rangeOrList(p: Pattern, name: (v: number) => string): string {
  if (p.kind === 'range') return `from ${name(p.from)} to ${name(p.to)}`;
  return `in ${list(listed(p).map(name))}`;
}

const month = (v: number) => MONTH_NAMES[v - 1];
const day = (v: number) => DAY_NAMES[v];

/** One day item, as it leads a sentence (lower case; the sentence is capitalised later). */
function itemText(item: DayItem): string {
  switch (item.kind) {
    case 'dom': {
      const p = item.pattern;
      if (p.kind === 'range') return `from the ${ordinal(p.from)} to the ${ordinal(p.to)}`;
      return p.kind === 'all' ? 'every day' : `on the ${list(listed(p).map(ordinal))}`;
    }
    case 'dow': {
      const p = item.pattern;
      if (item.named === 'weekdays') return 'every weekday';
      if (item.named === 'weekends') return 'at weekends';
      if (p.kind === 'single') return `every ${day(p.value)}`;
      if (p.kind === 'range') return `from ${day(p.from)} to ${day(p.to)}`;
      return p.kind === 'all' ? 'every day' : `on ${list(listed(p).map(day))}`;
    }
    case 'last':
      return item.offset === 0
        ? 'on the last day of the month'
        : `${item.offset} ${plural(item.offset, 'day')} before the last day of the month`;
    case 'lastWeekday': return 'on the last weekday of the month';
    case 'firstWeekday': return 'on the first weekday of the month';
    case 'nearestWeekday': return `on the weekday nearest the ${ordinal(item.day)}${item.withinMonth ? ', within the month' : ''}`;
    case 'lastDow': return `on the last ${day(item.dow)} of the month`;
    case 'nthDow': return `on the ${NTH[item.n - 1]} ${day(item.dow)} of the month`;
  }
}

/** A day-of-week item after "or": "on Mondays", "on weekdays", otherwise as it leads. */
function orText(item: DayItem): string {
  if (item.kind !== 'dow') return itemText(item);
  if (item.named === 'weekdays') return 'on weekdays';
  return item.pattern.kind === 'single' ? `on ${day(item.pattern.value)}s` : itemText(item);
}

/** A day-of-week item after "if it is": "a Monday or Friday", "a weekday", "the last Friday of the month". */
function ifText(item: DayItem): string {
  if (item.kind !== 'dow') return itemText(item).replace(/^on /, '');
  if (item.named === 'weekdays') return 'a weekday';
  if (item.named === 'weekends') return 'a Saturday or Sunday';
  return `a ${list(dowValues(item.pattern).map(day), 'or')}`;
}

/** The day phrase, and the ", if it is a …" condition that an AND of both day fields adds after the times. */
function dayParts(m: Calendar): { lead: DescriptionPart[]; condition: DescriptionPart[] } {
  const d = m.days;
  const field = (f: DayField, text: (i: DayItem) => string): DescriptionPart =>
    ({ text: list(f.items.map(text)), span: f.span });
  const ofMonth = (f: DayField, words: string): DescriptionPart[] =>
    (plainDom(f) && !m.months ? [{ text: words, span: null }] : []);
  switch (d.kind) {
    case 'every': return { lead: [], condition: [] };
    case 'date': return { lead: [{ text: `on ${month(d.month)} ${ordinal(d.day)}`, span: d.span }], condition: [] };
    case 'dom': return { lead: [field(d.dom, itemText), ...ofMonth(d.dom, ' of every month')], condition: [] };
    case 'dow': return { lead: [field(d.dow, itemText)], condition: [] };
    case 'either':
      return {
        lead: [field(d.dom, itemText), ...ofMonth(d.dom, ' of the month'), { text: ' or ', span: null }, field(d.dow, orText)],
        condition: [],
      };
    case 'both':
      return {
        lead: [field(d.dom, itemText), ...ofMonth(d.dom, ' of every month')],
        condition: [{ text: ', ', span: null }, { text: `if it is ${list(d.dow.items.map(ifText), 'or')}`, span: d.dow.span }],
      };
  }
}

/** ", in January and July", then ", in 2027 only"; a year field that allows every year says nothing unless verbose (", every year"). */
function monthYearParts(m: Calendar, ctx: RenderContext): DescriptionPart[] {
  const parts: DescriptionPart[] = [];
  if (m.months) parts.push({ text: ', ', span: null }, { text: rangeOrList(m.months.pattern, month), span: m.months.span });
  if (m.years?.wide) {
    // Every year allowed: said only in verbose output, and about a field that restricts nothing.
    if (ctx.verbose) parts.push({ text: ', ', span: null }, { text: 'every year', span: null });
  } else if (m.years) {
    const p = m.years.pattern;
    const text = p.kind === 'single' ? `in ${p.value} only` : rangeOrList(p, String);
    parts.push({ text: ', ', span: null }, { text, span: m.years.span });
  }
  return parts;
}

/** "Every hour", "Every 90 seconds", "Every 1 hour and 30 minutes". */
function intervalText(amounts: Amounts): string {
  const [only] = amounts;
  if (amounts.length === 1 && only.value === 1) return `Every ${only.unit}`;
  return `Every ${list(amounts.map((a) => `${a.value} ${plural(a.value, a.unit)}`))}`;
}

function body(m: Meaning, ctx: RenderContext): DescriptionPart[] {
  if (m.kind === 'never') return [{ text: 'Never', span: m.span }];
  if (m.kind === 'startup') return [{ text: 'At startup', span: m.span }];
  if (m.kind === 'interval') {
    return [
      { text: intervalText(m.amounts), span: m.span },
      ...(ctx.verbose ? [{ text: ', counted from when the schedule starts', span: null }] : []),
    ];
  }
  const { lead, condition } = dayParts(m);
  if (m.time.kind === 'cadence') {
    const head = cadenceParts(m.time, m.seconds, ctx);
    const days = lead.length > 0 ? [{ text: ', ', span: null }, ...lead] : [];
    return [...head, ...days, ...condition, ...monthYearParts(m, ctx)];
  }
  const { times, span } = m.time;
  const texts = times.map((c) => clockText(c, c.s !== 0 || (ctx.verbose && m.seconds), ctx));
  return [
    ...(lead.length > 0 ? lead : [{ text: 'every day', span: null }]),
    { text: ' ', span: null },
    { text: `at ${list(texts)}`, span },
    ...condition,
    ...monthYearParts(m, ctx),
  ];
}

export function renderEn(m: Meaning, ctx: RenderContext): DescriptionPart[] {
  const parts = body(m, ctx);
  // A schedule that never runs, or runs at startup, has no time of day for a timezone to qualify.
  if (!ctx.verbose || m.kind === 'never' || m.kind === 'startup') return parts;
  return [...parts, { text: ', ', span: null }, { text: ctx.timezone === 'UTC' ? 'UTC' : `${ctx.timezone} time`, span: null }];
}
