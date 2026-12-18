# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). While the major version is `0`, the
public API may still change in a minor release; each such change is listed here.

## 0.3.0 — 2026-12-18

### Added

- `convert(schedule, to, opts?)` writes a schedule in another dialect so that it fires at exactly
  the same times, or refuses with a code and the span of the part that cannot move. Notes report what
  the expression cannot show: a dropped crontab command, daylight saving, the first run of an
  interval, and GitHub Actions' five-minute minimum.
- Convert cases in the corpus (`corpus/cases/convert/`) with their schema and rules.
- `getDialect(id)` and the `DialectSpec` and `FieldSpec` types are exported: each dialect's fields,
  ranges, names and special tokens, for editors and legends.

### Changed

- The size budget is 16 KB gzipped, up from 14 KB, for `convert`.

## 0.2.0 — 2026-12-18

### Added

**Describing.** `describe(s, opts?)` turns a schedule, or a string it parses first, into one sentence
in plain language, returned as `{ text, parts, locale }` and never thrown. Every part carries the
`[start, end)` span of the expression it came from (`null` for joining words and for phrases about
unrestricted fields), so an editor can highlight `1` in `0 2 * * 1` when the reader hovers "Monday".
It covers every schedule the parser accepts, in all five dialects: lists and ranges, steps that do and
do not divide their field, the day-of-month and day-of-week rule of each dialect (OR or AND, decided as
`next` decides it), Quartz's `L`, `L-3`, `LW`, `15W`, `6L` and `6#3`, macros, intervals, and a schedule
that can never run ("Never"). `describe` is also on `createCore(tz)`.

- Options: `locale`, `use24h` (default 12-hour for `en`, 24-hour for `fr`) and `verbose` (zero seconds,
  the timezone, and "every year" for a year field that allows every year), beside `dialect` and
  `timezone`. An unknown locale falls back to its base language, else to English, and
  `Description.locale` says which was used.
- Locales: `en`, `fr` and `en-x-piglatin`, a pseudo-locale that runs the English sentence through Pig
  Latin so untranslated text stands out. **The French wording is an unreviewed draft:** every French
  corpus case is flagged `needs-fluent-check` until a fluent speaker has checked it.
- The corpus gains `corpus/cases/describe/{en,fr,en-x-piglatin}.json` (319 cases), a
  `describe-case.schema.json`, and a "Describe cases" section in `corpus/README.md` for port authors.
  Property tests run over every dialect and locale, and a coverage test checks the corpus.

### Changed

- The bundle limit rises from 12 KB to 14 KB gzipped (13570 bytes with `describe`; the 0.1.0 release
  was 7668).

## 0.1.0 — 2026-09-21

First release. The parser and the run-time engine, for five dialects.

### Added

**Parsing.** `parse(input, opts?)` returns a `Result` — never throws, for any input, including one
that is not a string. Supports five dialects:

- `vixie` — Linux crontab, matching cronie
- `kubernetes` — a CronJob's `spec.schedule`, matching robfig/cron v3 as Kubernetes pins it
- `github-actions` — a workflow's `on.schedule` `cron:` entry
- `quartz` — Java Quartz's `CronExpression`, including `L`, `L-3`, `LW`, `15W`, `6L` and `6#3`
- `aws` — EventBridge's `cron(...)` and `rate(...)`

The dialect is detected when not given, and `candidates` names every dialect that reads the
expression identically rather than guessing between them. Macros (`@daily` and friends) and a
trailing crontab command are understood. Every field and term carries its `[start, end)` character
span into the untouched input, wrapper included.

**Run times.** `next`, `prev` and `matches`, each accepting a parsed `Schedule` or a string, with
`from`, `count`, `until` and `inclusive` options, returning the instant, the wall time with its
offset, and DST detail where it applies.

**DST, modelled per dialect rather than picked once.** A run in a spring-forward gap is caught up
(vixie), skipped (kubernetes, quartz, aws) or advanced to the next valid time (github-actions); a run
in a fall-back overlap fires on the first pass, the second pass, or both, depending on the dialect and
on whether the schedule is fixed-time or wildcard. Runs in a transition are tagged `skipped-adjusted`,
`ambiguous-first` or `ambiguous-second`.

**Intervals.** Kubernetes `@every 1h30m` (Go duration grammar) and EventBridge `rate(5 minutes)`,
parsed to `Schedule.interval` and computed arithmetically from an `anchor` option. The two platforms
disagree about the first run — Kubernetes fires one interval after the anchor, AWS at the anchor
itself — and both behaviours are reproduced.

**Custom timezone data.** `createCore(tz)` accepts an implementation of the small `Tz` interface, for
tests or a runtime without `Intl` zone support.

**The corpus.** `corpus/` holds the dialect data, the closed list of behaviour strategies, JSON
Schemas and 146 cases, with `DERIVATION.md` recording where each behaviour was read from — the cronie
and Quartz source, robfig/cron v3, and GitHub's and AWS's documentation — and an Assumptions list
naming every behaviour that no platform documents, so a guess is never presented as a fact.

### Notes

- Zero runtime dependencies. ESM and CommonJS builds with type declarations. 7668 bytes gzipped.
- Requires a runtime with `Intl.DateTimeFormat` timezone support.
- `describe`, `lint` and `convert` are planned and not in this release.
