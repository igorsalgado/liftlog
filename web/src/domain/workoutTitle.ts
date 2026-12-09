/**
 * Workout title, a calculated value (docs/CONTRACT.md section 3).
 * Mirror of `backend/app/services/workout_title.py`.
 */
import { CATEGORY_LABELS, type Category } from './categories'

export const EMPTY_TITLE = 'Treino de hoje'

/**
 * `"Treino de peito, ombro e bíceps"`.
 *
 * `categoriesInOrder` is one category per set (or per exercise), already sorted by
 * `exerciseOrder`, then `setNumber`. Repeated categories count once, at their first
 * appearance. Without categories the title is "Treino de hoje".
 */
export function workoutTitle(categoriesInOrder: Iterable<Category>): string {
  const labels = [...new Set(categoriesInOrder)].map((category) => CATEGORY_LABELS[category])
  if (labels.length === 0) return EMPTY_TITLE
  if (labels.length === 1) return `Treino de ${labels[0]}`
  return `Treino de ${labels.slice(0, -1).join(', ')} e ${labels[labels.length - 1]}`
}
