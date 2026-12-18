import type { DialectSpec } from '../dialects';
import type { ConvertError, Field, Result, Schedule } from '../types';
import { specials, writeField } from './write';

/** Which days a schedule runs on: every day, as one field says, or as both say combined by OR or AND. */
export type DayRule = 'all' | 'dom' | 'dow' | 'or' | 'and';

const SPECIAL_KINDS = ['last', 'lastWeekday', 'nearestWeekday', 'lastDow', 'nthDow'];

function coversAll(f: Field, size: number): boolean {
  if (f.terms.some((t) => t.kind === 'unspecified')) return true;
  return !f.terms.some((t) => SPECIAL_KINDS.includes(t.kind)) && f.values.length === size;
}

const selectsNothing = (f: Field) => f.values.length === 0 && f.terms.every((t) => t.kind === 'any' || t.kind === 'range');

/** The day rule of a parsed pair of day fields under the dialect that parsed them (`star` is already its strategy's). */
export function dayRule(dom: Field, dow: Field, d: DialectSpec): DayRule {
  const domAll = coversAll(dom, 31);
  const dowAll = coversAll(dow, 7);
  if (d.domDow === 'or' && !dom.star && !dow.star) {
    if (domAll || dowAll) return 'all';
    // An empty field (vixie's reversed range) adds no days to an OR, so the other field decides.
    const domEmpty = selectsNothing(dom);
    const dowEmpty = selectsNothing(dow);
    if (domEmpty !== dowEmpty) return domEmpty ? 'dow' : 'dom';
    return domEmpty ? 'and' : 'or';
  }
  if (domAll && dowAll) return 'all';
  if (domAll) return 'dow';
  if (dowAll) return 'dom';
  return 'and';
}

const sig = (f: Field) => ({ values: f.values, specials: specials(f) });

/** The days a schedule's fields select, comparable across dialects. */
export function daySignature(s: Schedule, d: DialectSpec): string | null {
  const dom = s.fields.find((f) => f.name === 'dayOfMonth');
  const dow = s.fields.find((f) => f.name === 'dayOfWeek');
  if (!dom || !dow) return null;
  const rule = dayRule(dom, dow, d);
  return JSON.stringify({
    rule,
    dom: rule === 'dow' || rule === 'all' ? null : sig(dom),
    dow: rule === 'dom' || rule === 'all' ? null : sig(dow),
  });
}

const fail = (code: ConvertError['code'], message: string, span: [number, number]): Result<never, ConvertError> =>
  ({ ok: false, error: { code, message, span } });

/** The two day fields as the target must write them, or why it cannot. */
export function writeDays(dom: Field, dow: Field, from: DialectSpec, to: DialectSpec): Result<[string, string], ConvertError> {
  const question = to.domDow === 'exclusive-question';
  const open = question ? '?' : '*';
  const both: [number, number] = [dom.span[0], dow.span[1]];
  const specOf = (name: Field['name']) => to.fields.find((f) => f.name === name)!;

  const write = (f: Field, avoidStar: boolean): Result<Field, ConvertError> => {
    const g = writeField(f, specOf(f.name), to, { avoidStar });
    if (g) return { ok: true, value: g };
    const special = f.terms.find((t) => SPECIAL_KINDS.includes(t.kind));
    return special
      ? fail('special-day', `${to.id} has no "${special.raw}"`, special.span)
      : fail('never-runs', `"${f.raw}" selects nothing, so this schedule never runs`, f.span);
  };

  switch (dayRule(dom, dow, from)) {
    case 'all':
      return { ok: true, value: ['*', open] };
    case 'dom': {
      const w = write(dom, false);
      return w.ok ? { ok: true, value: [w.value.raw, open] } : w;
    }
    case 'dow': {
      const w = write(dow, false);
      return w.ok ? { ok: true, value: [open, w.value.raw] } : w;
    }
    case 'or': {
      if (question) return fail('days-or', `${to.id} cannot run on days that match either field; it needs "?" in one of them`, both);
      const a = write(dom, true);
      if (!a.ok) return a;
      const b = write(dow, true);
      return b.ok ? { ok: true, value: [a.value.raw, b.value.raw] } : b;
    }
    case 'and': {
      const refuse = () => fail('days-and', `${to.id} cannot run only on days that match both fields`, both);
      if (question) return refuse();
      const a = write(dom, false);
      if (!a.ok) return a;
      const b = write(dow, false);
      if (!b.ok) return b;
      return dayRule(a.value, b.value, to) === 'and' ? { ok: true, value: [a.value.raw, b.value.raw] } : refuse();
    }
  }
}
