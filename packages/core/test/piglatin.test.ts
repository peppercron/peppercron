import { describe, expect, it } from 'vitest';
import { createCore } from '../src/core';
import { pigLatin, pigLatinParts } from '../src/describe/piglatin';
import { intlTz } from '../src/tz-intl';

const d = createCore(intlTz).describe;

describe('pigLatin', () => {
  it.each([
    ['Every Monday at 2:00 AM', 'Everyway Ondaymay atway 2:00 AMway'],
    ['friday', 'idayfray'], ['Friday', 'Idayfray'], ['PM', 'PMay'],
    ['the 1st and 15th', 'ethay 1st andway 15th'], ['Wednesday', 'Ednesdayway'],
    ['yearly', 'earlyyay'], [', ', ', '], ['', ''],
  ])('pigLatin(%j)', (input, want) => expect(pigLatin(input)).toBe(want));

  it.each([
    ['rhythm', 'ythmrhay'], ['Rhythm', 'Ythmrhay'], ['my', 'ymay'], ['Sky', 'Yskay'],
    ['Quartz', 'Uartzqay'], ['AM', 'AMway'], ['3rd', '3rd'], ['a1b', 'a1b'], ['x9', 'x9'],
    ['Europe/London', 'Europeway/Ondonlay'], ['2:00:30 AM', '2:00:30 AMway'],
  ])('pigLatin(%j) edge cases', (input, want) => expect(pigLatin(input)).toBe(want));

  it('maps parts and keeps their spans', () => {
    expect(pigLatinParts([{ text: 'Every day ', span: null }, { text: 'at 2:00 AM', span: [0, 3] }]))
      .toEqual([{ text: 'Everyway ayday ', span: null }, { text: 'atway 2:00 AMway', span: [0, 3] }]);
  });
});

describe('describe in en-x-piglatin', () => {
  it('renders English through pigLatin, keeps spans and names its locale', () => {
    expect(d('0 2 * * 1', { dialect: 'vixie', locale: 'en-x-piglatin' })).toEqual({
      ok: true,
      value: {
        text: 'Everyway Ondaymay atway 2:00 AMway',
        locale: 'en-x-piglatin',
        parts: [
          { text: 'Everyway Ondaymay', span: [8, 9] },
          { text: ' ', span: null },
          { text: 'atway 2:00 AMway', span: [0, 3] },
        ],
      },
    });
  });

  it('defaults to a 12-hour clock and honours use24h', () => {
    const r12 = d('0 14 * * *', { dialect: 'vixie', locale: 'en-x-piglatin' });
    const r24 = d('0 14 * * *', { dialect: 'vixie', locale: 'en-x-piglatin', use24h: true });
    expect(r12.ok && r12.value.text).toBe('Everyway ayday atway 2:00 PMay');
    expect(r24.ok && r24.value.text).toBe('Everyway ayday atway 14:00');
  });
});
