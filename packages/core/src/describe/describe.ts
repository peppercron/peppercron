import { fail, ok } from '../result';
import type {
  Description, DescriptionPart, DescribeOptions, Locale, ParseError, ParseOptions, Result, Schedule,
} from '../types';
import { meaningOf, type Meaning, type Renderer } from './meaning';
import { pigLatinParts } from './piglatin';
import { renderEn } from './render-en';
import { renderFr } from './render-fr';

type Parse = (input: string, opts?: ParseOptions | null) => Result<Schedule, ParseError>;

const LOCALES: readonly Locale[] = ['en', 'fr', 'en-x-piglatin'];

/** Pig Latin is English with each part's text transformed afterwards. */
const RENDERERS: Record<Locale, Renderer> = { en: renderEn, fr: renderFr, 'en-x-piglatin': renderEn };

/** The whole tag, then its language subtag, else 'en'; never an error. */
export function resolveLocale(tag: string | undefined): Locale {
  if (typeof tag !== 'string') return 'en';
  const lower = tag.toLowerCase().replace(/_/g, '-');
  const exact = LOCALES.find((l) => l === lower);
  if (exact) return exact;
  const base = lower.split('-')[0];
  return base === 'fr' ? 'fr' : 'en';
}

const sameSpan = (a: DescriptionPart['span'], b: DescriptionPart['span']) =>
  a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]);

/** Drop empty parts, merge neighbours with the same span, capitalise the first letter. */
function normalise(parts: DescriptionPart[]): DescriptionPart[] {
  const out: DescriptionPart[] = [];
  for (const p of parts) {
    if (p.text === '') continue;
    const last = out[out.length - 1];
    if (last && sameSpan(last.span, p.span)) last.text += p.text;
    else out.push({ text: p.text, span: p.span });
  }
  if (out.length > 0) out[0].text = out[0].text.charAt(0).toUpperCase() + out[0].text.slice(1);
  return out;
}

function meaningIn(s: Schedule): Meaning | null {
  try {
    return meaningOf(s);
  } catch {
    return null;
  }
}

export function createDescribe(parse: Parse) {
  return function describe(s: Schedule | string, opts?: DescribeOptions): Result<Description, ParseError> {
    try {
      const o: DescribeOptions = typeof opts === 'object' && opts !== null ? opts : {};
      const isSchedule = typeof s === 'object' && s !== null;

      let schedule: Schedule;
      let meaning: Meaning | null;
      if (isSchedule) {
        schedule = s;
        meaning = meaningIn(schedule);
        if (!meaning) {
          // A hand-built or malformed object: describe what its source says instead.
          const again = parse(String(s.source), { dialect: s.dialect, timezone: s.timezone });
          if (!again.ok) return again;
          schedule = again.value;
          meaning = meaningIn(schedule);
        }
      } else {
        const parsed = parse(s, { dialect: o.dialect, timezone: o.timezone });
        if (!parsed.ok) return parsed;
        schedule = parsed.value;
        meaning = meaningIn(schedule);
      }
      if (!meaning) return fail('bad-token', 'This schedule cannot be described', [0, String(schedule.source).length]);

      const locale = resolveLocale(o.locale);
      const rendered = normalise(RENDERERS[locale](meaning, {
        use24h: o.use24h ?? locale === 'fr',
        verbose: o.verbose === true,
        timezone: schedule.timezone,
      }));
      const parts = locale === 'en-x-piglatin' ? pigLatinParts(rendered) : rendered;
      return ok({ text: parts.map((p) => p.text).join(''), parts, locale });
    } catch {
      return fail('bad-token', 'This schedule cannot be described', [0, 0]);
    }
  };
}
