import { getDialect } from '../dialects';
import type {
  Conversion, ConvertError, ConvertErrorCode, Dialect, ParseError, ParseOptions, Result, Schedule, Span, Tz,
} from '../types';

type Parse = (input: string, opts?: ParseOptions | null) => Result<Schedule, ParseError>;

export type ConvertResult = Result<Conversion, ConvertError>;

export const refuse = (code: ConvertError['code'], message: string, span: Span): Result<never, ConvertError> =>
  ({ ok: false, error: { code, message, span } });

const unverified = (): Result<never, ConvertError> =>
  refuse('unverified' satisfies ConvertErrorCode, 'peppercron could not prove this conversion exact; please report it', [0, 0]);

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
      return unverified();
    } catch {
      return unverified();
    }
  };
}
