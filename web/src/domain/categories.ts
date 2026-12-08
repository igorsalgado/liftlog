/**
 * Exercise categories, in the fixed display order (docs/CONTRACT.md).
 * Mirror of `backend/app/core/categories.py`.
 */

export const CATEGORIES = ['braco', 'ombro', 'costas', 'pernas', 'peito'] as const

export type Category = (typeof CATEGORIES)[number]

/** Label of each category inside sentences (workout title): lowercase, with accent. */
export const CATEGORY_LABELS: Readonly<Record<Category, string>> = {
  braco: 'braço',
  ombro: 'ombro',
  costas: 'costas',
  pernas: 'pernas',
  peito: 'peito',
}

export function isCategory(value: string): value is Category {
  return (CATEGORIES as readonly string[]).includes(value)
}

/** First letter upper case: `"braço"` → `"Braço"` (Python `str.capitalize` on these labels). */
export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Standalone label, for chips and headings: `"Braço"`. */
export function categoryTitle(category: Category): string {
  return capitalize(CATEGORY_LABELS[category])
}
