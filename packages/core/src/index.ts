import { createCore } from './core';
import { getDialect } from './dialects';
import { intlTz } from './tz-intl';

export type * from './types';
export type { DialectSpec, FieldSpec } from './dialects';
export { createCore, getDialect, intlTz };

const core = createCore(intlTz);

export const parse = core.parse;
export const next = core.next;
export const prev = core.prev;
export const matches = core.matches;
export const describe = core.describe;
export const convert = core.convert;
