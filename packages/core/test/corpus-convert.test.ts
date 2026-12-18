import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import AjvModule from 'ajv';
import { describe, expect, it } from 'vitest';
import { createCore } from '../src/core';
import { intlTz } from '../src/tz-intl';
import type { ConvertOptions, Dialect } from '../src/types';
import { CORPUS, readJson } from './helpers/corpus';

interface ConvertCase {
  id: string;
  input: string;
  options?: ConvertOptions;
  to: string;
  expect?: { expression: string; from: string; notes: string[] };
  expectError?: { code: string; span: [number, number] };
}

const Ajv = ((AjvModule as unknown as { default?: unknown }).default ?? AjvModule) as typeof AjvModule;
const validate = new Ajv({ allErrors: true }).compile(readJson<object>('schemas/convert-case.schema.json'));
const { convert } = createCore(intlTz);

for (const file of readdirSync(join(CORPUS, 'cases', 'convert')).filter((f) => f.endsWith('.json'))) {
  describe(`corpus convert: ${file}`, () => {
    const cases = readJson<ConvertCase[]>(`cases/convert/${file}`);

    it('matches the case schema', () => {
      validate(cases);
      expect(validate.errors ?? []).toEqual([]);
    });

    it.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
      const r = convert(c.input, c.to as Dialect, c.options ?? {});
      if (c.expect) {
        expect(r.ok ? { expression: r.value.expression, from: r.value.from, notes: r.value.notes.map((n) => n.code) } : r.error)
          .toEqual(c.expect);
      } else {
        expect(r.ok ? r.value : { code: r.error.code, span: r.error.span }).toEqual(c.expectError);
      }
    });
  });
}
