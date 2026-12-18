import type { DayField, Meaning, Pattern, Time } from './meaning';

/** Language-neutral helpers for the renderers; every word comes from the caller. */

export type Cadence = Extract<Time, { kind: 'cadence' }>;
export type Calendar = Extract<Meaning, { kind: 'calendar' }>;
export type Amounts = Extract<Meaning, { kind: 'interval' }>['amounts'];

/** "A", "A and B", "A, B and C", with the caller's word for "and" (or "or"). */
export function list(items: string[], and: string): string {
  return items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1]}`;
}

/** The numbers a second or minute pattern stands for: "5", "10 to 20", "5, 20 and 35". */
export function numbers(p: Pattern, to: string, and: string): string {
  switch (p.kind) {
    case 'single': return String(p.value);
    case 'range': return `${p.from} ${to} ${p.to}`;
    case 'list': return list(p.values.map(String), and);
    default: {
      // Not produced for an 'at' or a listed minute narrowing, but still read truthfully: the field's 0-59 values.
      const values: string[] = [];
      for (let v = 0; v <= 59; v += p.kind === 'step' ? p.n : 1) values.push(String(v));
      return list(values, and);
    }
  }
}

/** The values of a single or a list. */
export const listed = (p: Pattern): number[] => (p.kind === 'single' ? [p.value] : p.kind === 'list' ? p.values : []);

/** Every day of a day-of-week pattern, in order; a range can wrap from Saturday to Sunday (Friday to Sunday). */
export function dowValues(p: Pattern): number[] {
  if (p.kind !== 'range') return listed(p);
  const out = [p.from];
  for (let v = p.from; v !== p.to; out.push(v)) v = v === 6 ? 0 : v + 1;
  return out;
}

/** Whether a day-of-month field is just plain day numbers, which take "of every month" when the month is `*`. */
export const plainDom = (f: DayField) => f.items.length === 1 && f.items[0].kind === 'dom';
