/**
 * Calendar helpers over local dates `YYYY-MM-DD`. They work on the date alone (UTC
 * arithmetic, no time zone), so the result never depends on the device's clock settings.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function parse(date: string): Date {
  const match = ISO_DATE.exec(date)
  if (match === null) throw new RangeError(`invalid date: ${date}`)
  const [, y, m, d] = match
  const parsed = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  if (parsed.toISOString().slice(0, 10) !== date) throw new RangeError(`invalid date: ${date}`)
  return parsed
}

export function addDays(date: string, days: number): string {
  const parsed = parse(date)
  parsed.setUTCDate(parsed.getUTCDate() + days)
  return parsed.toISOString().slice(0, 10)
}

/** Abbreviated pt-BR weekday, lowercase: `seg` … `dom`. */
const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const // getUTCDay(): 0 = Sunday

export function weekday(date: string): string {
  return WEEKDAYS[parse(date).getUTCDay()]
}

/** `2026-12-07` → `07/12`. */
export function dayMonth(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`
}

/** `2026-12-07` → `07/12/2026`. */
export function dayMonthYear(date: string): string {
  return `${dayMonth(date)}/${date.slice(0, 4)}`
}
