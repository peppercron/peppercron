import type { DescriptionPart, Span } from '../types';
import { clock12, hour12, pad, type Clock } from './clock';
import type { DayField, DayItem, IntervalUnit, Meaning, Pattern, RenderContext, Unit } from './meaning';
import {
  type Amounts, type Cadence, type Calendar, dowValues, list as listWith, listed, numbers as numbersWith, plainDom,
} from './render-shared';

/** `2 h 00`, `14 h 30`, `2 h 00 min 30 s`; `minuit` and `midi` on either clock. */
function clockText(c: Clock, showSeconds: boolean, ctx: RenderContext): string {
  if (c.m === 0 && c.s === 0 && c.h === 0) return 'minuit';
  if (c.m === 0 && c.s === 0 && c.h === 12) return 'midi';
  if (!ctx.use24h) return clock12(c, showSeconds);
  return `${c.h} h ${pad(c.m)}${showSeconds ? ` min ${pad(c.s)} s` : ''}`;
}

/** An hour on its own, as in "pendant les heures de 9 h": `9 h` on the 24-hour clock, `9 AM` on the 12-hour one. */
const hourText = (h: number, ctx: RenderContext) => (ctx.use24h ? `${h} h` : hour12(h));

/** "A", "A et B", "A, B et C"; or with "ou". */
const list = (items: string[], and = 'et') => listWith(items, and);

/** The numbers a second or minute pattern stands for: "5", "10 à 20", "5, 20 et 35". */
const numbers = (p: Pattern) => numbersWith(p, 'à', 'et');

/** French takes the singular below 2 ("1 heure", "1,5 heure"). */
const plural = (n: number, unit: string) => (n < 2 ? unit : `${unit}s`);

/** "de mars", but "d'avril", "d'août", "d'octobre". */
const de = (word: string) => (/^[aeiou]/.test(word) ? `d'${word}` : `de ${word}`);

const UNIT: Record<Unit, string> = { second: 'seconde', minute: 'minute', hour: 'heure' };

/** Where a non-dividing step restarts its count. */
const RESTART: Record<Unit, string> = { second: 'chaque minute', minute: 'chaque heure', hour: 'minuit' };

/** The separator before the 'at' phrase, and the phrase. */
function atPhrase(at: NonNullable<Cadence['at']>): [string, string] {
  const p = at.pattern;
  if (p.kind === 'single') {
    if (at.unit === 'second') return [' ', `à la seconde ${p.value}`];
    if (at.second !== 0) return [' ', `à ${p.value} min ${pad(at.second)} s`];
    return p.value === 0 ? [', ', "à l'heure pile"] : [' ', `à la minute ${p.value}`];
  }
  const which = `${UNIT[at.unit]}s ${numbers(p)}`;
  if (at.unit === 'minute' && at.second !== 0) return [' ', `à la seconde ${at.second} des ${which}`];
  return [' ', `${p.kind === 'range' ? 'des' : 'aux'} ${which}`];
}

function cadenceParts(t: Cadence, seconds: boolean, ctx: RenderContext): DescriptionPart[] {
  const parts: DescriptionPart[] = [];
  const add = (separator: string, text: string, span: Span | null) => {
    if (parts.length > 0) parts.push({ text: separator, span: null });
    parts.push({ text, span });
  };
  const { every, at, minute, hour } = t;

  add('', every.n === 1 ? `Toutes les ${UNIT[every.unit]}s` : `Toutes les ${every.n} ${UNIT[every.unit]}s`, every.span);
  if (at) add(...atPhrase(at), at.span);
  if (!every.divides) add(', ', `en recommençant à ${RESTART[every.unit]}`, every.span);

  if (minute) {
    const p = minute.pattern;
    if (p.kind === 'step') {
      add(', ', `toutes les ${p.n} minutes`, minute.span);
      if (!p.divides) add(', ', `en recommençant à ${RESTART.minute}`, minute.span);
    } else {
      add(' ', `pendant ${p.kind === 'single' ? 'la minute' : 'les minutes'} ${numbers(p)}`, minute.span);
      if (!hour) add(' ', 'de chaque heure', null);
    }
  }

  if (hour) {
    const p = hour.pattern;
    if (p.kind === 'step') {
      add(', ', `toutes les ${p.n} heures`, hour.span);
      if (!p.divides) add(', ', `en recommençant à ${RESTART.hour}`, hour.span);
    } else {
      // A comma once anything follows the frequency: "Toutes les 15 minutes de …" but "Toutes les heures, à l'heure pile, de …".
      const separator = parts.length > 1 ? ', ' : ' ';
      const show = (c: Clock) => clockText(c, c.s !== 0 || (ctx.verbose && seconds), ctx);
      add(separator, p.kind === 'list'
        ? `pendant les heures de ${list(p.values.map((h) => hourText(h, ctx)))}`
        : `de ${show(hour.first)} à ${show(hour.last)}`, hour.span);
    }
  }
  return parts;
}

const DAY_NAMES = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTH_NAMES = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];
/** Masculine, agreeing with the weekday names. */
const NTH = ['premier', 'deuxième', 'troisième', 'quatrième', 'cinquième'];

/** "1er" for the first; plain numbers otherwise ("le 15"). */
const ordinal = (n: number) => (n === 1 ? '1er' : String(n));

/** "en janvier", "de mars à juin", "d'avril à août", "en janvier, avril, juillet et octobre" (and the same shape for years). */
function rangeOrList(p: Pattern, name: (v: number) => string): string {
  if (p.kind === 'range') return `${de(name(p.from))} à ${name(p.to)}`;
  return `en ${list(listed(p).map(name))}`;
}

const month = (v: number) => MONTH_NAMES[v - 1];
const day = (v: number) => DAY_NAMES[v];
const theDay = (v: number) => `le ${day(v)}`;
const theDate = (v: number) => `le ${ordinal(v)}`;

/** One day item, as it leads a sentence (lower case; the sentence is capitalised later). */
function itemText(item: DayItem): string {
  switch (item.kind) {
    case 'dom': {
      const p = item.pattern;
      if (p.kind === 'range') return `du ${ordinal(p.from)} au ${ordinal(p.to)}`;
      return p.kind === 'all' ? 'tous les jours' : list(listed(p).map(theDate));
    }
    case 'dow': {
      const p = item.pattern;
      if (item.named === 'weekdays') return 'du lundi au vendredi';
      if (item.named === 'weekends') return 'le week-end';
      if (p.kind === 'single') return `tous les ${day(p.value)}s`;
      if (p.kind === 'range') return `du ${day(p.from)} au ${day(p.to)}`;
      return p.kind === 'all' ? 'tous les jours' : list(listed(p).map(theDay));
    }
    case 'last':
      return item.offset === 0
        ? 'le dernier jour du mois'
        : `${item.offset} ${plural(item.offset, 'jour')} avant le dernier jour du mois`;
    case 'lastWeekday': return 'le dernier jour ouvré du mois';
    case 'firstWeekday': return 'le premier jour ouvré du mois';
    case 'nearestWeekday': return `le jour ouvré le plus proche du ${ordinal(item.day)}${item.withinMonth ? ', dans le même mois' : ''}`;
    case 'lastDow': return `le dernier ${day(item.dow)} du mois`;
    case 'nthDow': return `le ${NTH[item.n - 1]} ${day(item.dow)} du mois`;
  }
}

/** A day-of-week item after "ou": "le lundi", otherwise as it leads. */
function orText(item: DayItem): string {
  return item.kind === 'dow' && !item.named && item.pattern.kind === 'single' ? theDay(item.pattern.value) : itemText(item);
}

/** A day-of-week item after "s'il tombe": "un lundi ou un vendredi", "un jour ouvré", "le dernier vendredi du mois". */
function ifText(item: DayItem): string {
  if (item.kind !== 'dow') return itemText(item);
  if (item.named === 'weekdays') return 'un jour ouvré';
  if (item.named === 'weekends') return 'un samedi ou un dimanche';
  return list(dowValues(item.pattern).map((v) => `un ${day(v)}`), 'ou');
}

/** The day phrase, and the ", s'il tombe un …" condition that an AND of both day fields adds after the times. */
function dayParts(m: Calendar): { lead: DescriptionPart[]; condition: DescriptionPart[] } {
  const d = m.days;
  const field = (f: DayField, text: (i: DayItem) => string): DescriptionPart =>
    ({ text: list(f.items.map(text)), span: f.span });
  const ofMonth = (f: DayField, words: string): DescriptionPart[] =>
    (plainDom(f) && !m.months ? [{ text: words, span: null }] : []);
  switch (d.kind) {
    case 'every': return { lead: [], condition: [] };
    case 'date': return { lead: [{ text: `le ${ordinal(d.day)} ${month(d.month)}`, span: d.span }], condition: [] };
    case 'dom': return { lead: [field(d.dom, itemText), ...ofMonth(d.dom, ' de chaque mois')], condition: [] };
    case 'dow': return { lead: [field(d.dow, itemText)], condition: [] };
    case 'either':
      return {
        lead: [field(d.dom, itemText), ...ofMonth(d.dom, ' du mois'), { text: ' ou ', span: null }, field(d.dow, orText)],
        condition: [],
      };
    case 'both':
      return {
        lead: [field(d.dom, itemText), ...ofMonth(d.dom, ' de chaque mois')],
        condition: [{ text: ', ', span: null }, { text: `s'il tombe ${list(d.dow.items.map(ifText), 'ou')}`, span: d.dow.span }],
      };
  }
}

/** ", en janvier et juillet", then ", en 2027 uniquement"; a year field that allows every year says nothing unless verbose (", chaque année"). */
function monthYearParts(m: Calendar, ctx: RenderContext): DescriptionPart[] {
  const parts: DescriptionPart[] = [];
  if (m.months) parts.push({ text: ', ', span: null }, { text: rangeOrList(m.months.pattern, month), span: m.months.span });
  if (m.years?.wide) {
    // Every year allowed: said only in verbose output, and about a field that restricts nothing.
    if (ctx.verbose) parts.push({ text: ', ', span: null }, { text: 'chaque année', span: null });
  } else if (m.years) {
    const p = m.years.pattern;
    const text = p.kind === 'single' ? `en ${p.value} uniquement` : rangeOrList(p, String);
    parts.push({ text: ', ', span: null }, { text, span: m.years.span });
  }
  return parts;
}

const INTERVAL_UNIT: Record<IntervalUnit, string> = {
  nanosecond: 'nanoseconde', microsecond: 'microseconde', millisecond: 'milliseconde',
  second: 'seconde', minute: 'minute', hour: 'heure', day: 'jour',
};

/** "Toutes les heures", "Toutes les 90 secondes", "Toutes les 1 heure et 30 minutes", "Tous les jours". */
function intervalText(amounts: Amounts): string {
  const [only] = amounts;
  // "jour" is masculine; every other unit is feminine.
  const every = only.unit === 'day' ? 'Tous les' : 'Toutes les';
  if (amounts.length === 1 && only.value === 1) return `${every} ${INTERVAL_UNIT[only.unit]}s`;
  const amount = (a: Amounts[number]) => `${String(a.value).replace('.', ',')} ${plural(a.value, INTERVAL_UNIT[a.unit])}`;
  return `${every} ${list(amounts.map(amount))}`;
}

function body(m: Meaning, ctx: RenderContext): DescriptionPart[] {
  if (m.kind === 'never') return [{ text: 'Jamais', span: m.span }];
  if (m.kind === 'startup') return [{ text: 'Au démarrage', span: m.span }];
  if (m.kind === 'interval') {
    return [
      { text: intervalText(m.amounts), span: m.span },
      ...(ctx.verbose ? [{ text: ', à compter du démarrage de la planification', span: null }] : []),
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
    ...(lead.length > 0 ? lead : [{ text: 'tous les jours', span: null }]),
    { text: ' ', span: null },
    { text: `à ${list(texts)}`, span },
    ...condition,
    ...monthYearParts(m, ctx),
  ];
}

export function renderFr(m: Meaning, ctx: RenderContext): DescriptionPart[] {
  const parts = body(m, ctx);
  // A schedule that never runs, or runs at startup, has no time of day for a timezone to qualify.
  if (!ctx.verbose || m.kind === 'never' || m.kind === 'startup') return parts;
  return [...parts, { text: ', ', span: null }, { text: ctx.timezone === 'UTC' ? 'UTC' : `heure ${ctx.timezone}`, span: null }];
}
