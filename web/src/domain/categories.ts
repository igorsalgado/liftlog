/**
 * Exercise categories, in the fixed display order (docs/CONTRACT.md).
 * Mirror of `backend/app/core/categories.py`.
 */

export const CATEGORIES = [
  'biceps',
  'triceps',
  'ombro',
  'costas',
  'quadriceps',
  'posterior',
  'gluteos',
  'panturrilhas',
  'peito',
] as const

export type Category = (typeof CATEGORIES)[number]

/** Label of each category inside sentences (workout title): lowercase, with accent. */
export const CATEGORY_LABELS: Readonly<Record<Category, string>> = {
  biceps: 'bíceps',
  triceps: 'tríceps',
  ombro: 'ombro',
  costas: 'costas',
  quadriceps: 'quadríceps',
  posterior: 'posterior de coxa',
  gluteos: 'glúteos',
  panturrilhas: 'panturrilhas',
  peito: 'peito',
}

export function isCategory(value: string): value is Category {
  return (CATEGORIES as readonly string[]).includes(value)
}

/** First letter upper case: `"bíceps"` → `"Bíceps"` (Python `str.capitalize` on these labels). */
export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Standalone label, for chips and headings: `"Bíceps"`. */
export function categoryTitle(category: Category): string {
  return capitalize(CATEGORY_LABELS[category])
}
