# peppercron

Parse cron schedules and compute when they run, correctly across timezones and DST.

- Zero runtime dependencies. Works in Node and in the browser.
- Never throws. `parse`, `describe` and `convert` return a result; `next`, `prev` and `matches` return `[]` or `false` for input they cannot use.
- DST behaviour follows what each scheduler really does: derived from the cronie, Quartz and robfig/cron source where there is one, and from GitHub's and AWS's own documentation where there is not - with every remaining gap written down as an explicit assumption rather than a guess (see the corpus [Assumptions list](../../corpus/README.md#assumptions)).
- Every parsed field and term carries its character span in the source, for editors and error underlines.
- Every schedule can be described in plain language, in English, French or Pig Latin, with each phrase linked to the part of the expression it came from.
- Converts a schedule between dialects exactly, or says why it cannot.
- Under 16 KB gzipped.

Five dialects are supported. `lint` is planned.

| Dialect | What it is | A run in a gap (spring forward) | A run in an overlap (fall back) |
| --- | --- | --- | --- |
| `vixie` | Linux crontab, matching cronie | A fixed-time job catches up, once per skipped wall time it matches | A fixed-time job fires once, on the first pass; a wildcard job on both |
| `kubernetes` | A CronJob's `spec.schedule` (robfig/cron v3, as pinned by Kubernetes) | Silently skipped - no run, no catch-up | Fires twice, once on each pass |
| `github-actions` | A workflow's `on.schedule` `cron:` entry | A fixed-time job advances to the next valid time, once per gap | A fixed-time job fires once, on the first pass; a wildcard job on both |
| `quartz` | Java Quartz's `CronExpression` | Skipped - no run | Fires once, on the second pass |
| `aws` | EventBridge's `cron(...)` and `rate(...)` | Skipped - no run | Fires once, on the first pass |

## Install

```sh
npm install peppercron
```

The package ships ESM and CommonJS builds with type declarations. It needs a runtime with `Intl.DateTimeFormat` timezone support, which every current browser and Node version has.

## Parse

```ts
import { parse } from 'peppercron';

const r = parse('0 9 * * MON-FRI', { timezone: 'Europe/London' });
if (r.ok) {
  r.value.dialect;          // 'vixie' (detected)
  r.value.fields[4].values; // [1, 2, 3, 4, 5]  (Sunday is always 0)
  r.value.fields[4].span;   // [8, 15]
  r.value.candidates;       // ['vixie', 'kubernetes', 'github-actions'] - all three read this the same way
}

parse('0 25 * * *');
// { ok: false, error: { code: 'out-of-range', message: '25 is outside 0-23 for hour', span: [2, 4] } }
```

`parse(input, opts?)` takes:

| Option | Default | Meaning |
| --- | --- | --- |
| `dialect` | detected | `'vixie'`, `'kubernetes'`, `'github-actions'`, `'quartz'` or `'aws'`. When omitted, the dialect is detected from the expression; if more than one fits, `candidates` lists them. |
| `timezone` | `'UTC'` | An IANA zone name such as `'America/New_York'`. |

Detection is honest about ambiguity rather than guessing: a plain five-field expression parses
identically under several dialects, so `candidates` names all of them.

```ts
parse('0 9 * * 1');
// r.value.dialect: 'vixie', r.value.candidates: ['vixie', 'kubernetes', 'github-actions']
```

AWS expressions may be wrapped in `cron(...)`; the bare fields parse too. Spans still index the
original string, wrapper included:

```ts
const r = parse('cron(15 10 ? * 6L *)');
// r.value.dialect: 'aws'
// r.value.fields[0]: { name: 'minute', raw: '15', span: [5, 7], ... } - span skips the "cron(" prefix
```

It also understands macros such as `@daily`, and a pasted crontab line with a command on the end (the command is returned as `trailing`).

Quartz terms are parsed into structured form: `L`, `L-3`, `LW`, `15W`, `6L` and `6#3`.

Spans are `[start, end)` offsets into the untouched input string, in UTF-16 code units (the same units as JavaScript string indices).

## Run times

```ts
import { parse, next, prev, matches } from 'peppercron';

const s = parse('0 9 * * MON-FRI', { timezone: 'Europe/London' });
if (s.ok) {
  next(s.value, { from: new Date('2026-09-21T00:00:00Z'), count: 2 });
  // [ { at: 2026-09-21T08:00:00.000Z, local: '2026-09-21T09:00:00+01:00' },
  //   { at: 2026-09-22T08:00:00.000Z, local: '2026-09-22T09:00:00+01:00' } ]
}

prev('*/15 * * * *', { from: new Date('2026-09-21T00:00:00Z'), count: 2 });
// newest first: 23:45, then 23:30 on 2026-09-20

matches('*/15 * * * *', new Date('2026-09-21T00:15:00Z')); // true
```

`next`, `prev` and `matches` accept a parsed `Schedule` or a string. A string is parsed with the defaults above (detected dialect, UTC), so parse it yourself when you need a timezone.

| Option | Default | Meaning |
| --- | --- | --- |
| `from` | now | Where to start. Exclusive unless `inclusive` is set. |
| `count` | 10 | How many runs to return, from 1 to 1000. |
| `until` | 5 years from `from` | Stop here. The search never looks further than 5 years. |
| `inclusive` | `false` | Include a run that falls exactly on `from`. |
| `anchor` | `from` | When an interval schedule (`@every`, `rate(...)`) was created or started; its runs are `anchor + k * interval`. Ignored by calendar schedules. See Intervals below. |

Each run is `{ at, local, dst?, scheduled? }`: the instant, the wall time in the schedule's zone with its offset, and DST details when they apply.

`matches(schedule, at, opts?)` takes a third argument, `{ anchor? }`: the same `anchor` as `next`/`prev`, required for an interval schedule (there is no `from` to default it to; without one `matches` is always `false` there) and ignored by a calendar schedule.

## Intervals

Kubernetes CronJobs and AWS EventBridge also accept an interval form - "every N seconds", not a calendar expression - as their whole schedule text instead of five fields:

```ts
import { parse, next, matches } from 'peppercron';

parse('@every 1h30m', { dialect: 'kubernetes' });
// r.value.interval: { seconds: 5400, raw: '@every 1h30m', span: [0, 12] }, r.value.fields: []

parse('rate(5 minutes)', { dialect: 'aws' });
// r.value.interval: { seconds: 300, raw: 'rate(5 minutes)', span: [0, 15] }
```

An interval schedule's runs are pure arithmetic - `anchor + k * interval.seconds` - not a calendar walk, so `next`, `prev` and `matches` need an **anchor**: when the schedule was created. Pass one with the `anchor` option; when omitted it defaults to `from`, i.e. "if this were created right now, when would it next fire":

```ts
const k = parse('@every 5m', { dialect: 'kubernetes' });
if (k.ok) {
  next(k.value, { from: new Date('2026-09-21T10:00:00Z'), count: 2 });
  // no anchor given, so it defaults to `from`:
  // [ { at: 2026-09-21T10:05:00.000Z, local: '2026-09-21T10:05:00+00:00' },
  //   { at: 2026-09-21T10:10:00.000Z, local: '2026-09-21T10:10:00+00:00' } ]

  matches(k.value, new Date('2026-09-21T10:05:00Z'));                                    // false - no anchor
  matches(k.value, new Date('2026-09-21T10:05:00Z'), { anchor: new Date('2026-09-21T10:00:00Z') }); // true
}
```

`matches` has no `from` to default the anchor to, so without one it is always `false`. `prev` *does* default it to `from`, and since the anchor floors to a whole second, what that gives you depends on the dialect and on `from` itself. An `after-anchor` dialect (Kubernetes) always returns `[]` here: even its first run sits strictly after the anchor, so nothing can be strictly before a `from` that equals it. An `at-anchor` dialect (AWS) returns `[]` only when `from` is itself a whole second and `inclusive` is not set, so the floored anchor equals `from` exactly and `prev`'s strictly-before test excludes it; for any other `from` - in particular the default `from: new Date()`, which almost always carries milliseconds - or with `inclusive: true`, it returns the single run at the floored anchor, since that instant is at or before `from`. Pass a real anchor to either when you mean it.

Kubernetes and AWS disagree on which run is first. Kubernetes's `@every` fires one interval *after* the anchor; AWS's `rate(...)` fires *at* the anchor itself:

```ts
const anchor = new Date('2026-09-21T10:00:00Z');
const k2 = parse('@every 5m', { dialect: 'kubernetes' });
const a2 = parse('rate(5 minutes)', { dialect: 'aws' });
if (k2.ok && a2.ok) {
  next(k2.value, { anchor, from: anchor, inclusive: true, count: 1 });
  // [ { at: 2026-09-21T10:05:00.000Z, local: '2026-09-21T10:05:00+00:00' } ]  -- one interval after the anchor

  next(a2.value, { anchor, from: anchor, inclusive: true, count: 1 });
  // [ { at: 2026-09-21T10:00:00.000Z, local: '2026-09-21T10:00:00+00:00' } ]  -- the anchor itself
}
```

Intervals ignore time zones and DST entirely - `rate(1 day)` is a fixed 24 hours of absolute time, not "the same wall clock time tomorrow":

```ts
const s = parse('rate(1 day)', { dialect: 'aws', timezone: 'America/New_York' });
if (s.ok) {
  const a = new Date('2026-03-07T17:00:00Z'); // 12:00 EST, the day before a spring-forward
  next(s.value, { anchor: a, from: a, count: 2 });
  // [ { at: 2026-03-08T17:00:00.000Z, local: '2026-03-08T13:00:00-04:00' },  -- 24h later, now 13:00 local (DST shifted the wall clock)
  //   { at: 2026-03-09T17:00:00.000Z, local: '2026-03-09T13:00:00-04:00' } ]
}
```

## Describe

```ts
import { describe } from 'peppercron';

const d = describe('0 0 * * 1');
if (d.ok) {
  d.value.text;   // 'Every Monday at midnight'
  d.value.parts;  // [ { text: 'Every Monday', span: [8, 9] },
                  //   { text: ' ', span: null },
                  //   { text: 'at midnight', span: [0, 3] } ]
  d.value.locale; // 'en'
}
```

`describe(s, opts?)` turns a schedule into one sentence. `s` is a parsed `Schedule` or a string; a string is parsed first with `opts.dialect` and `opts.timezone`, and a string that does not parse returns the same `ParseError` that `parse` would. A `Schedule` is described with its own dialect and timezone, and `opts.dialect` and `opts.timezone` are ignored. It never throws, for any input.

It returns `{ ok: true, value: { text, parts, locale } }`:

| Field | Meaning |
| --- | --- |
| `text` | The sentence. The first letter is capitalised and there is no full stop. |
| `parts` | The same sentence in reading order, split into phrases. Concatenating their `text` gives `text` exactly. |
| `locale` | The locale actually used, after fallback. |

| Option | Default | Meaning |
| --- | --- | --- |
| `locale` | `'en'` | `'en'`, `'fr'` or `'en-x-piglatin'`. The whole tag is matched first (ignoring case, with `_` read as `-`), then its language subtag (`'fr-CA'` and `'fr_CA'` give `'fr'`); anything else gives `'en'`. It is never an error: read `locale` on the result to see what was used. |
| `use24h` | `false` for `en` and `en-x-piglatin`, `true` for `fr` | The 24-hour clock (`14:00`, or `14 h 00` in French) instead of `2:00 PM`. Midnight and noon are always the words "midnight" and "noon". |
| `verbose` | `false` | Adds what the short form leaves out; see below. |
| `dialect`, `timezone` | as for `parse` | Used only when `s` is a string. |

### Parts and spans

Each part has a `span`: the `[start, end)` offsets into `Schedule.source` of the part of the expression that phrase describes. A site can use it to highlight `1` in `0 0 * * 1` while the reader hovers "Every Monday".

- A joining word (`' '`, `', '`) and a phrase about an unrestricted field (the "Every day" in "Every day at 2:00 AM") have `span: null`.
- Adjacent parts with the same span are merged into one, so a `null` joiner and the unrestricted phrase next to it read as a single part (`'Every day '` in the second example below).
- A phrase that covers several fields has one span over all of them: "at 2:00 AM" covers minute and hour, so `[0, 3]` in `0 2 * * *`. The time fields are always adjacent, so the span is contiguous.
- For a macro such as `@daily`, every non-null span is the macro's span; for an interval (`@every 1h30m`, `rate(5 minutes)`) it is the interval's.

### Examples

A frequency leads with how often it runs, and the day phrase follows after a comma:

```ts
describe('*/15 9-17 * * 1-5', { dialect: 'vixie' });
// text: 'Every 15 minutes from 9:00 AM to 5:45 PM, every weekday'
// parts: [ { text: 'Every 15 minutes', span: [0, 4] },
//          { text: ' ', span: null },
//          { text: 'from 9:00 AM to 5:45 PM', span: [5, 9] },
//          { text: ', ', span: null },
//          { text: 'every weekday', span: [14, 17] } ]
```

`verbose` adds the zero seconds, the timezone and, for a year field that allows every year, "every year". Here Quartz has a seconds field, so the clock reads `2:00:00 AM`:

```ts
describe('0 0 2 * * ?', { dialect: 'quartz', timezone: 'Europe/London', verbose: true });
// text: 'Every day at 2:00:00 AM, Europe/London time'
// parts: [ { text: 'Every day ', span: null },
//          { text: 'at 2:00:00 AM', span: [0, 5] },
//          { text: ', Europe/London time', span: null } ]
```

When the day-of-month and day-of-week fields are both set, dialects that OR them say so plainly, and `describe` does not judge it:

```ts
describe('0 0 1 * 1', { dialect: 'vixie' });
// text: 'On the 1st of the month or on Mondays at midnight'
// parts: [ { text: 'On the 1st', span: [4, 5] },
//          { text: ' of the month or ', span: null },
//          { text: 'on Mondays', span: [8, 9] },
//          { text: ' ', span: null },
//          { text: 'at midnight', span: [0, 3] } ]
```

### How it reads

The sentence is written the way a person would say it. The rules below are the common ones; every one is pinned by a case in the [corpus](../../corpus/README.md#describe-cases-casesdescribejson).

- **Times.** A schedule with a single second value (dialects without a seconds field count as second 0) and at most 6 minute-and-hour combinations lists its clock times and leads with the days: `0 9,13,17 * * *` is "Every day at 9:00 AM, 1:00 PM and 5:00 PM". Anything else is a frequency and leads with it: `*/15 * * * *` is "Every 15 minutes", `0 9-17 * * *` is "Every hour, on the hour, from 9:00 AM to 5:00 PM". A step that does not divide its field says where it restarts: `*/7 * * * *` is "Every 7 minutes, counting from the top of each hour". Seconds appear when they are not zero (Quartz `30 0 2 * * ?` is "Every day at 2:00:30 AM").
- **Days.** `1-5` (or `MON-FRI`, or `2-6` in Quartz) is "every weekday" and Saturday plus Sunday is "at weekends", however they are written. A day-of-month step is listed, since it restarts each month. Quartz's `L`, `L-3`, `LW`, `15W`, `6L` and `6#3` read as "the last day of the month", "3 days before the last day of the month", "the last weekday of the month", "the weekday nearest the 15th", "the last Friday of the month" and "the third Friday of the month". Quartz never moves `nW` into another month, so `1W` is "the first weekday of the month" and from `28W` on it is "the weekday nearest the 30th, within the month". When a schedule applies both day fields together (AND rather than OR), the day-of-week part follows as a condition: "On the 13th of every month at midnight, if it is a Monday or Friday". Which of the two applies is decided per dialect, exactly as `next` decides it.
- **Months and years.** They come last: ", in January and July", ", from March to June", ", in 2027 only". A year field that allows every year is left out, and `verbose` reads it as "every year". A day-of-month and a month that are each a single value read as a date: `0 0 1 1 *` is "On January 1st at midnight".
- **Macros.** A macro reads as its expansion: `@daily` is "Every day at midnight", `@weekly` is "Every Sunday at midnight". `@reboot` is "At startup".
- **Intervals.** `@every 1h30m` is "Every 1 hour and 30 minutes" and `rate(5 minutes)` is "Every 5 minutes", in the units as written. A Kubernetes `@every` really runs at whole seconds, with a floor of one, so when the written amounts do not say that exactly (`@every 100ms`, `@every 1m500ms`) the whole seconds it runs at are read in the largest of hours, minutes and seconds that divides them: "Every second", "Every minute". `verbose` adds ", counted from when the schedule starts", because an interval's runs depend on its anchor.
- **A schedule that never runs.** An expression such as vixie's `5-1` in the minute field matches nothing, and reads "Never". Under OR day semantics an empty day side drops out instead, so `0 0 5-1 * 1` is "Every Monday at midnight".
- **Wrapping ranges.** An hour range that wraps past midnight reads from its first run to its last only when it runs every day: Quartz `0 */30 22-2 * * ?` is "Every 30 minutes from 10:00 PM to 2:30 AM". With any day, month or year restriction the hours are listed instead, because the overnight window would otherwise seem to start on a day that does not run: `0 */30 22-2 ? * 2-6` is "Every 30 minutes during the 12 AM, 1 AM, 2 AM, 10 PM and 11 PM hours, every weekday". A minute or second range is never read as wrapping: `0-10,50-59 9 * * *` lists its minutes.
- **Verbose.** `verbose` shows seconds on every clock time in a dialect that has a seconds field, appends the timezone (`', Europe/London time'`, or `', UTC'`), and, when the schedule has a year field that allows every year, adds ", every year" (a restricted year range appears with or without `verbose`, and a schedule with no year field gets nothing). A schedule that never runs, and `@reboot`, get no timezone.

### Locales

- `en`: English, 12-hour clock by default.
- `fr`: French, 24-hour clock by default (`2 h 00`, `14 h 30`; with `use24h: false` it uses `2:00 AM`). **The French wording is an unreviewed draft.** Every French case in the corpus is flagged `needs-fluent-check`, and until a fluent speaker has been through them you should treat the phrasing as provisional.
- `en-x-piglatin`: a pseudo-locale. It is the English sentence with each word run through Pig Latin, which makes any text that was never routed through `describe` stand out when you are testing a translation seam. Digits are left alone, as is any run of letters touching a digit (`1st`), and spans are unchanged; `Every Monday at 2:00 AM` becomes `Everyway Ondaymay atway 2:00 AMway`, so the AM of a clock time is transformed too. A word is a run of ASCII letters not touching a digit; one starting with a vowel gets `way`, otherwise its leading consonants move to the end followed by `ay`.

```ts
describe('0 0 * * 1', { locale: 'fr' });
// text: 'Tous les lundis à minuit'
// parts: [ { text: 'Tous les lundis', span: [8, 9] },
//          { text: ' ', span: null },
//          { text: 'à minuit', span: [0, 3] } ]
```

## Convert

```ts
import { convert } from 'peppercron';

convert('0 2 * * 1', 'quartz', { dialect: 'vixie' });
// { ok: true, value: { expression: '0 0 2 ? * 2', from: 'vixie', notes: [] } }

convert('0 0 1 * 1', 'aws', { dialect: 'vixie' });
// { ok: false, error: { code: 'days-or', message: '...', span: [4, 9] } }
```

`convert(s, to, opts?)` writes a schedule in another dialect so that it fires at exactly the same times. `s` is a parsed `Schedule` or a string, read as `parse` would read it with `opts.dialect` and `opts.timezone` (the dialect is detected when you leave it out, and `value.from` says which one was used). It never throws.

The same schedule in each dialect:

| Dialect | Every Monday at 02:00 |
| --- | --- |
| `vixie`, `kubernetes`, `github-actions` | `0 2 * * 1` |
| `quartz` | `0 0 2 ? * 2` |
| `aws` | `cron(0 2 ? * MON *)` (from `0 2 * * MON`; names stay names) |

Fields that mean the same thing in the target are copied as you typed them; only what has to change is rewritten. Every result is parsed again in the target and checked against the source before it is returned, so a conversion is exact or it is refused. Nothing approximate comes back.

**When it refuses**, `error.span` marks the part of the input that cannot move:

| `code` | Why |
| --- | --- |
| `seconds` | A seconds value other than 0, for a dialect with no seconds field. |
| `year` | A restricted year, for a dialect with no year field or a narrower year range. |
| `special-day` | `L`, `W`, `LW`, `nL` or `n#k`, for a dialect that lacks it. |
| `days-or` | Both day fields restricted, meaning either one (`0 0 1 * 1`: the 1st *or* any Monday). Quartz and AWS cannot say OR. |
| `days-and` | Both day fields restricted, meaning both at once. Only vixie and GitHub Actions can say it, and only with a leading `*` (`*/2`). |
| `interval` | `@every` or `rate(...)` to a dialect without one (a clock-based expression fires at different times), or a duration `rate(...)` cannot hold (not whole minutes). |
| `reboot` | `@reboot`, which only vixie has. |
| `never-runs` | A field the target cannot write at all (a vixie range that is empty). |
| `not-in-source` | A term the source dialect itself does not support. |
| `unverified` | The final check failed. This is a bug: please report it. |

A string that does not parse returns the same `ParseError` that `parse` would.

**Notes** come with a successful conversion. They are true of it but the expression cannot show them:

| `code` | When |
| --- | --- |
| `command-dropped` | A crontab line's command was left out. |
| `dst` | The timezone has daylight saving. Every dialect handles the clock changes differently (see [DST](#dst)), so runs near them can differ. |
| `first-run` | Between `@every` and `rate(...)`: AWS runs as soon as the schedule is created, Kubernetes one interval later. |
| `github-minimum` | GitHub Actions runs a schedule at most once every 5 minutes, and two runs can come closer than that. |

The timezone is never part of the expression in any dialect: set it where your scheduler takes it.

## Dialect data

`getDialect(id)` returns a dialect's data as the corpus defines it (`corpus/dialects/<id>.json`): its fields in order, with each field's range, whether it takes month or day names, and which special tokens (`?`, `L`, `W`, `#`) it allows, plus its macros and behaviour strategies. An unknown id returns `undefined`. It is meant for editors and legends: what each field accepts, in the dialect the user picked.

## DST

The same expression behaves differently on different schedulers, and the library models that.

**Clocks go forward (a gap).** cronie runs a fixed-time job that fell in the gap as soon as the gap ends; Quartz skips it.

```ts
const s = parse('0,30 2 * * *', { dialect: 'vixie', timezone: 'America/New_York' });
next(s.value, { from: new Date('2026-03-07T12:00:00Z'), count: 3 });
// 02:00 and 02:30 do not exist on 2026-03-08, so cronie runs both at 03:00:
// { at: 2026-03-08T07:00:00Z, local: '2026-03-08T03:00:00-04:00', dst: 'skipped-adjusted', scheduled: '2026-03-08T02:00:00' }
// { at: 2026-03-08T07:00:00Z, local: '2026-03-08T03:00:00-04:00', dst: 'skipped-adjusted', scheduled: '2026-03-08T02:30:00' }
// { at: 2026-03-09T06:00:00Z, local: '2026-03-09T02:00:00-04:00' }
```

**Clocks go back (an overlap).** A wall time happens twice. cronie runs a fixed-time job on the first pass only; Quartz fires on the second pass only. Runs in an overlap are tagged `ambiguous-first` or `ambiguous-second`.

**The other three dialects, in a sentence each.** Kubernetes silently skips a run that falls in a gap and, in an overlap, fires it twice, once on each pass. GitHub Actions advances a gap run to the next valid time (its own documented example: `2:30 -> 3:00`); its overlap behaviour is undocumented and this library's choice - a fixed-time job on the first pass only, like cronie - is an assumption, not a spec. AWS EventBridge skips a gap run and, in an overlap, fires it once, on the first pass only.

Catch-up runs can share one instant, so runs are non-decreasing rather than strictly increasing. If you page with `from: lastRun.at`, ask for a full page rather than `count: 1`, and de-duplicate on `at` plus `scheduled`.

The exact rules, and the source code and documentation they were derived from, are in the [corpus](../../corpus/README.md); its [Assumptions list](../../corpus/README.md#assumptions) names every behaviour that isn't actually documented anywhere, including GitHub's overlap and AWS's wildcard-schedule DST behaviour.

## Custom timezone data

The default build reads timezone data from `Intl`. To supply your own (for tests, or a runtime without `Intl` zones), implement the small `Tz` interface and call `createCore`:

```ts
import { createCore, type Tz } from 'peppercron';

const tz: Tz = {
  isValid: (zone) => zone === 'UTC',
  offsetAt: () => 0,
  transitions: () => [],
};
const { parse, next, prev, matches, describe } = createCore(tz);
```

## Licence

MIT
