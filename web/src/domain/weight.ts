/**
 * Weights are JSON numbers with at most 2 decimals (docs/API.md). To compare and format
 * them exactly, like the back end's `Decimal`, work in integer hundredths of a kg.
 */

/** `50.25` → `5025`. Rounds to 2 places, like the back end's `WeightKg`. */
export function toCents(weightKg: number): number {
  return Math.round(weightKg * 100)
}

/**
 * `30`, `2,5`, `12,25`: integer without decimals, else comma and up to 2 places.
 * Mirror of `format_weight` in `backend/app/services/export_md.py`.
 */
export function formatWeight(weightKg: number): string {
  const cents = toCents(weightKg)
  const whole = Math.trunc(cents / 100)
  const fraction = cents % 100
  if (fraction === 0) return String(whole)
  return `${whole},${String(fraction).padStart(2, '0').replace(/0$/, '')}`
}
