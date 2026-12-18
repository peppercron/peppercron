import { getDialect, type DialectSpec } from '../dialects';
import type {
  Conversion, ConvertError, ConvertErrorCode, ConvertNote, Dialect, Field, FieldName, Interval, ParseError, ParseOptions,
  Result, Schedule, Span, Tz,
} from '../types';
import { region } from '../parse/forms';
import { daySignature, writeDays } from './days';
import { sameValues, writeField } from './write';

type Parse = (input: string, opts?: ParseOptions | null) => Result<Schedule, ParseError>;

export type ConvertResult = Result<Conversion, ConvertError>;

export const refuse = (code: ConvertError['code'], message: string, span: Span): Result<never, ConvertError> =>
  ({ ok: false, error: { code, message, span } });

const unverified = (): Result<never, ConvertError> =>
  refuse('unverified' satisfies ConvertErrorCode, 'peppercron could not prove this conversion exact; please report it', [0, 0]);

/** The years every dialect with a year field accepts. Years outside it are beyond what convert compares. */
const [FIRST_YEAR, LAST_YEAR] = [1970, 2099];

/** The years a field selects within the shared range, or null when it selects all of them. */
function yearsOf(y: Field): number[] | null {
  const years = y.values.filter((v) => v >= FIRST_YEAR && v <= LAST_YEAR);
  return years.length === LAST_YEAR - FIRST_YEAR + 1 ? null : years;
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
  const yearRestricted = year !== undefined && yearsOf(year) !== null;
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
      if (!w) return refuse('never-runs', `"${f.raw}" selects nothing, so this schedule never runs`, f.span);
      parts.push(w.raw);
    }
  }
  const text = parts.join(' ');
  return { ok: true, value: to.wrapper ? `${to.wrapper}(${text})` : text };
}

/** An interval in the target's own form: Kubernetes `@every` or AWS `rate(...)`. */
function writeInterval(i: Interval, to: DialectSpec): Result<string, ConvertError> {
  const n = i.seconds;
  if (to.interval === 'go-duration') {
    const h = Math.floor(n / 3600);
    const m = Math.floor((n % 3600) / 60);
    const sec = n % 60;
    return { ok: true, value: `@every ${h ? `${h}h` : ''}${m ? `${m}m` : ''}${sec ? `${sec}s` : ''}` };
  }
  if (to.interval === 'aws-rate' && n % 60 === 0) {
    const [count, unit] = n % 86400 === 0 ? [n / 86400, 'day'] : n % 3600 === 0 ? [n / 3600, 'hour'] : [n / 60, 'minute'];
    return { ok: true, value: `rate(${count} ${unit}${count === 1 ? '' : 's'})` };
  }
  return refuse('interval', to.interval === 'aws-rate'
    ? 'rate() counts whole minutes only'
    : `${to.id} has no fixed-interval form; a clock-based expression would run at different times`, i.span);
}

/** What a schedule fires on, comparable across dialects: the final check that a conversion is exact. */
function signature(s: Schedule, d: DialectSpec): string {
  if (s.interval) return `every ${s.interval.seconds}`;
  const get = (name: FieldName) => s.fields.find((f) => f.name === name);
  const year = get('year');
  return JSON.stringify([
    get('second')?.values ?? [0], get('minute')?.values, get('hour')?.values, get('month')?.values,
    year ? yearsOf(year) : null, daySignature(s, d),
  ]);
}

/** True when two runs can come less than 5 minutes apart. */
function underFiveMinutes(s: Schedule): boolean {
  const m = s.fields.find((f) => f.name === 'minute')?.values ?? [];
  const h = s.fields.find((f) => f.name === 'hour')?.values ?? [];
  if (m.some((v, i) => i > 0 && v - m[i - 1] < 5)) return true;
  const acrossHour = m.length > 0 && m[0] + 60 - m[m.length - 1] < 5;
  return acrossHour && h.some((x) => h.includes((x + 1) % 24));
}

const YEAR_SECONDS = 366 * 86400;

export function createConvert(parse: Parse, tz: Tz) {
  function notesFor(src: Schedule, from: DialectSpec, to: DialectSpec, out: Schedule): ConvertNote[] {
    const notes: ConvertNote[] = [];
    if (src.trailing) notes.push({ code: 'command-dropped', message: 'The command after the schedule was left out.' });
    const now = Math.floor(Date.now() / 1000);
    if (!src.interval && tz.transitions(src.timezone, now, now + YEAR_SECONDS).length > 0) {
      notes.push({ code: 'dst', message: `${from.id} and ${to.id} handle the daylight-saving changes in ${src.timezone} differently, so runs near them can differ.` });
    }
    if (src.interval && from.intervalFirst !== to.intervalFirst) {
      notes.push({ code: 'first-run', message: to.intervalFirst === 'at-anchor'
        ? `${to.id} runs as soon as the schedule is created; ${from.id} waits one interval first.`
        : `${to.id} waits one interval before the first run; ${from.id} runs as soon as the schedule is created.` });
    }
    if (to.id === 'github-actions' && underFiveMinutes(out)) {
      notes.push({ code: 'github-minimum', message: 'GitHub Actions runs scheduled workflows at most once every 5 minutes.' });
    }
    return notes;
  }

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

      let written: Result<string, ConvertError>;
      if (source.interval) written = writeInterval(source.interval, target);
      else if (source.fields.length === 0) {
        return refuse('reboot', `${target.id} has no "${source.macro ?? ''}"`, region(source.source));
      } else if (source.macro && target.macros[source.macro] === from.macros[source.macro]) {
        written = { ok: true, value: source.macro };
      } else written = writeCalendar(source, from, target);
      if (!written.ok) return written;

      const check = parse(written.value, { dialect: target.id, timezone: source.timezone });
      if (!check.ok || signature(check.value, target) !== signature(source, from)) return unverified();

      return {
        ok: true,
        value: { expression: written.value, from: source.dialect, notes: notesFor(source, from, target, check.value) },
      };
    } catch {
      return unverified();
    }
  };
}
