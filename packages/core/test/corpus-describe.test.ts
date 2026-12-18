import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import AjvModule from 'ajv';
import { describe, expect, it } from 'vitest';
import { createCore } from '../src/core';
import { intlTz } from '../src/tz-intl';
import type { DescribeOptions } from '../src/types';
import { CORPUS, readJson } from './helpers/corpus';

interface DescribeCase {
  id: string;
  input: string;
  options?: DescribeOptions;
  expect?: { text: string; locale: string; parts: { text: string; span: [number, number] | null }[] };
  expectError?: { code: string; span: [number, number] };
  provenance: { review?: string };
}

const Ajv = ((AjvModule as unknown as { default?: unknown }).default ?? AjvModule) as typeof AjvModule;
const validate = new Ajv({ allErrors: true }).compile(readJson<object>('schemas/describe-case.schema.json'));
const describeSchedule = createCore(intlTz).describe;

for (const file of readdirSync(join(CORPUS, 'cases', 'describe')).filter((f) => f.endsWith('.json'))) {
  describe(`corpus describe: ${file}`, () => {
    const cases = readJson<DescribeCase[]>(`cases/describe/${file}`);

    it('matches the case schema', () => {
      validate(cases);
      expect(validate.errors ?? []).toEqual([]);
    });

    if (file === 'fr.json') {
      it('marks every case for a fluent check', () => {
        expect(cases.filter((c) => !c.provenance.review).map((c) => c.id)).toEqual([]);
      });
    }

    it.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
      const r = describeSchedule(c.input, c.options ?? {});
      if (c.expect) {
        expect(r).toEqual({ ok: true, value: c.expect });
      } else {
        expect(r.ok).toBe(false);
        if (!r.ok) expect({ code: r.error.code, span: r.error.span }).toEqual(c.expectError);
      }
    });
  });
}
