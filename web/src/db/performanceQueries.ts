// stub: replaced by the Desempenho feature
import type { Category } from '@/domain/categories'

/** Fraction (0.049 = +4,9%); `null` when there is nothing to compare. */
export async function categoryProgressFor(
  _category: Category,
  _opts: { days: number },
): Promise<number | null> {
  return null
}
