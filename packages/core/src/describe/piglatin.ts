import type { DescriptionPart } from '../types';

const isVowel = (c: string) => 'aeiouAEIOU'.includes(c);
const isDigit = (c: string) => c >= '0' && c <= '9';

function word(w: string): string {
  if (isVowel(w[0])) return `${w}way`;
  // 'y' counts as a vowel except as the first letter.
  let i = 1;
  while (i < w.length && !isVowel(w[i]) && w[i] !== 'y' && w[i] !== 'Y') i++;
  if (i === w.length) return `${w}ay`;
  const out = w.slice(i) + w.slice(0, i).toLowerCase() + 'ay';
  return w[0] === w[0].toUpperCase() ? out[0].toUpperCase() + out.slice(1) : out;
}

/** The `en-x-piglatin` word transform; digits, punctuation and letters touching a digit are left alone. */
export function pigLatin(text: string): string {
  return text.replace(/[A-Za-z]+/g, (w, at: number) =>
    isDigit(text.charAt(at - 1)) || isDigit(text.charAt(at + w.length)) ? w : word(w));
}

export function pigLatinParts(parts: DescriptionPart[]): DescriptionPart[] {
  return parts.map((p) => ({ text: pigLatin(p.text), span: p.span }));
}
