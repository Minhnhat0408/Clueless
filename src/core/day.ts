// Study day = Asia/Tokyo (UTC+9, no DST) with a 04:00 rollover, i.e. UTC+5h then take the UTC date.
const SHIFT_MS = 5 * 60 * 60 * 1000;

export function studyDay(now: Date): string {
  return new Date(now.getTime() + SHIFT_MS).toISOString().slice(0, 10);
}

/** UTC instant at which the given study day begins (04:00 JST = 19:00 UTC the day before). */
export function dayStartUtc(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00Z`) - SHIFT_MS);
}
