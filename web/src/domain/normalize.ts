/**
 * Lowercase, strip accents (NFKD, drop combining marks), collapse spaces, trim.
 * Mirror of `normalize` in `backend/app/core/ids.py`.
 */
export function normalize(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}
