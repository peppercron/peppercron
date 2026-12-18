import type { DialectSpec, FieldSpec } from '../dialects';
import { parseField } from '../parse/field';
import type { Field, Term } from '../types';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

const isDow = (f: FieldSpec) => f.name === 'dayOfWeek';

/** A value in the target's own spelling. Day-of-week values arrive canonical (Sunday 0). */
function spell(v: number, f: FieldSpec, names: boolean): string {
  if (isDow(f)) return names ? DAYS[v] : String(v + (f.sundayIs ?? 0));
  return names && f.names === 'month' ? MONTHS[v - 1] : String(v);
}

/** One term in the target's syntax. `avoidStar` writes `*` as an explicit range, so the field is not a star. */
export function writeTerm(t: Term, f: FieldSpec, names: boolean, avoidStar: boolean): string {
  const s = (v: number) => spell(v, f, names);
  const step = (n: number) => (n > 1 ? `/${n}` : '');
  switch (t.kind) {
    case 'any': {
      if (!avoidStar) return `*${step(t.step)}`;
      const [lo, hi] = isDow(f) ? [0, 6] : [f.min, f.max];
      return `${s(lo)}-${s(hi)}${step(t.step)}`;
    }
    case 'range':
      return t.from === t.to && t.step === 1 ? s(t.from) : `${s(t.from)}-${s(t.to)}${step(t.step)}`;
    case 'unspecified': return '?';
    case 'last': return t.offset === 0 ? 'L' : `L-${t.offset}`;
    case 'lastWeekday': return 'LW';
    case 'nearestWeekday': return `${t.day}W`;
    case 'lastDow': return `${s(t.dow)}L`;
    case 'nthDow': return `${s(t.dow)}#${t.n}`;
  }
}

/** Sorted values as runs: three or more consecutive values become `a-b`. */
function compress(values: number[], f: FieldSpec, names: boolean): string {
  const nums = values;
  const parts: string[] = [];
  for (let i = 0; i < nums.length;) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    const a = spell(nums[i], f, names);
    const b = spell(nums[j], f, names);
    parts.push(j - i >= 2 ? `${a}-${b}` : j === i ? a : `${a},${b}`);
    i = j + 1;
  }
  return parts.join(',');
}

const SPECIAL = new Set(['last', 'lastWeekday', 'nearestWeekday', 'lastDow', 'nthDow']);

/** The terms only some dialects have (L, W, LW, nL, n#k), as comparable text. */
export const specials = (f: Field): string =>
  JSON.stringify(f.terms.filter((t) => SPECIAL.has(t.kind)).map(({ raw: _r, span: _s, unsupported: _u, ...body }) => body));

export const sameValues = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The source field rewritten for the target: the first of (a) the text as typed, (b) the terms in the target's
 * syntax, (c) the values as a list, that the target parses to the same values and special terms. null when none does.
 */
export function writeField(src: Field, f: FieldSpec, d: DialectSpec, opts?: { avoidStar?: boolean }): Field | null {
  const avoidStar = opts?.avoidStar === true;
  const names = /[a-z]{3}/i.test(src.raw);
  // Values are canonical (Sunday 0) on both sides, so a day-of-week typed in other numbering never passes.
  const candidates = [src.raw];
  candidates.push([...new Set(src.terms.map((t) => writeTerm(t, f, names, avoidStar)))].join(','));
  if (specials(src) === '[]' && src.values.length > 0) candidates.push(compress(src.values, f, names));

  for (const text of candidates) {
    const r = parseField({ text, span: [0, text.length] }, f, d);
    if (!r.ok) continue;
    const g = r.value;
    if (g.terms.some((t) => t.unsupported)) continue;
    if (!sameValues(g.values, src.values) || specials(g) !== specials(src)) continue;
    if (avoidStar && g.star) continue;
    return g;
  }
  return null;
}
