/** A time of day, 24-hour, as the renderers receive it. */
export interface Clock { h: number; m: number; s: number }

export const pad = (n: number) => String(n).padStart(2, '0');

/** `2:00 AM`, `12:00:30 PM`: the 12-hour clock every locale uses when `use24h` is false. */
export const clock12 = (c: Clock, showSeconds: boolean) =>
  `${c.h % 12 || 12}:${pad(c.m)}${showSeconds ? `:${pad(c.s)}` : ''} ${c.h < 12 ? 'AM' : 'PM'}`;

/** An hour on its own on the 12-hour clock: `9 AM`, `12 PM`. */
export const hour12 = (h: number) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
