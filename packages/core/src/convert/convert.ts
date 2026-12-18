import { getDialect, type DialectSpec } from '../dialects';
import type {
  Conversion, ConvertError, ConvertErrorCode, Dialect, Field, FieldName, ParseError, ParseOptions, Result, Schedule, Span, Tz,
} from '../types';
import { writeDays } from './days';
import { sameValues, writeField } from './write';

type Parse = (input: string, opts?: ParseOptions | null) => Result<Schedule, ParseError>;

export type ConvertResult = Result<Conversion, ConvertError>;

export const refuse = (code: ConvertError['code'], message: string, span: Span): Result<never, ConvertError> =>
  ({ ok: false, error: { code, message, span } });

const unverified = (): Result<never, ConvertError> =>
  refuse('unverified' satisfies ConvertErrorCode, 'peppercron could not prove this conversion exact; please report it', [0, 0]);

/** True when a year field leaves out some year of its own dialect's range. */
function restrictedYear(y: Field, d: DialectSpec): boolean {
  const f = d.fields.find((x) => x.name === 'year')!;
  return y.values.length !== f.max - f.min + 1;
}

/** A calendar schedule's fields written in the target dialect. */
function writeCalendar(src: Schedule, from: DialectSpec, to: DialectSpec): Result<string, ConvertError> {
  const get = (name: FieldName) => src.fields.find((f) => f.name === name);
  const has = (name: FieldName) => to.fields.some((f) => f.name === name);

  const second = get('second');
  if (second && !has('second') && !sameValues(second.values, [0])) {
    return refuse('seconds', `${to.id} has no seconds field, so it cannot run at second ${second.raw}`, second.span);
  }
  const year = get('year');
  const yearRestricted = year !== undefined && restrictedYear(year, from);
  if (year && yearRestricted && !has('year')) {
    return refuse('year', `${to.id} has no year field`, year.span);
  }

  const days = writeDays(get('dayOfMonth')!, get('dayOfWeek')!, from, to);
  if (!days.ok) return days;

  const parts: string[] = [];
  for (const tf of to.fields) {
    if (tf.name === 'dayOfMonth') parts.push(days.value[0]);
    else if (tf.name === 'dayOfWeek') parts.push(days.value[1]);
    else if (tf.name === 'second' && !second) parts.push('0');
    else if (tf.name === 'year') {
      if (year && yearRestricted) {
        const w = writeField(year, tf, to);
        if (!w) return refuse('year', `${to.id} only accepts years ${tf.min} to ${tf.max}`, year.span);
        parts.push(w.raw);
      } else if (!tf.optional) parts.push('*');
    } else {
      const f = get(tf.name)!;
      const w = writeField(f, tf, to);
      if (!w) return refuse('never-runs', `${to.id} cannot write "${f.raw}"`, f.span);
      parts.push(w.raw);
    }
  }
  const text = parts.join(' ');
  return { ok: true, value: to.wrapper ? `${to.wrapper}(${text})` : text };
}

export function createConvert(parse: Parse, _tz: Tz) {
  return function convert(s: Schedule | string, to: Dialect, opts?: ParseOptions | null): ConvertResult {
    try {
      const target = getDialect(String(to));
      if (!target) return refuse('unknown-dialect', `Unknown dialect "${String(to)}"`, [0, 0]);

      const o = typeof opts === 'object' && opts !== null ? opts : {};
      const parsed = typeof s === 'object' && s !== null
        ? parse(String(s.source), { dialect: s.dialect, timezone: s.timezone })
        : parse(s, { dialect: o.dialect, timezone: o.timezone });
      if (!parsed.ok) return parsed;
      const source = parsed.value;

      for (const f of source.fields) {
        const bad = f.terms.find((t) => t.unsupported);
        if (bad) return refuse('not-in-source', `${source.dialect} does not support "${bad.raw}"`, bad.span);
      }

      if (source.dialect === target.id) {
        return { ok: true, value: { expression: source.source, from: source.dialect, notes: [] } };
      }
      const from = getDialect(source.dialect)!;
      const written = writeCalendar(source, from, target);
      if (!written.ok) return written;
      return { ok: true, value: { expression: written.value, from: source.dialect, notes: [] } };
    } catch {
      return unverified();
    }
  };
}
