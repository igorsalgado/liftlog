/**
 * Deterministic IDs shared with the back end (docs/DATA_MODEL.md, ADR-05).
 * Mirror of `backend/app/core/ids.py`; both are checked against `shared/fixtures/ids.json`.
 */
import { v4 as uuidv4, v5 as uuidv5 } from 'uuid'
import { normalize } from './normalize'

export const NS_EXERCISE = '6f1c2a7e-3b0d-4e7a-9c55-0e1d2b3c4a01'
export const NS_WORKOUT = '6f1c2a7e-3b0d-4e7a-9c55-0e1d2b3c4a02'

export function exerciseId(userId: string, name: string): string {
  return uuidv5(`${userId}:${normalize(name)}`, NS_EXERCISE)
}

/** `date` is the local workout date, `YYYY-MM-DD`. */
export function workoutId(userId: string, date: string): string {
  return uuidv5(`${userId}:${date}`, NS_WORKOUT)
}

/** Sets get a random UUIDv4: every set is unique. */
export function newSetId(): string {
  return uuidv4()
}
