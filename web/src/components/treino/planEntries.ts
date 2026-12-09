// Unified list of the Treino screen: planned (no sets yet) and done (has sets) exercises.
import { PlanError } from '@/db/plan'
import type { DayExercise, PlanRecord } from '@/db/types'
import type { Category } from '@/domain/categories'

interface EntryBase {
  /** `nameNorm`: stable when a planned exercise gets its first set. */
  key: string
  exerciseOrder: number
  name: string
  category: Category
}

export interface PlannedEntry extends EntryBase {
  kind: 'planned'
  plan: PlanRecord
}

export interface DoneEntry extends EntryBase {
  kind: 'done'
  item: DayExercise
}

export type DayEntry = PlannedEntry | DoneEntry

export function buildEntries(done: readonly DayExercise[], planned: readonly PlanRecord[]): DayEntry[] {
  const doneKeys = new Set(done.map((d) => d.exercise.nameNorm))
  const entries: DayEntry[] = [
    ...done.map(
      (item): DoneEntry => ({
        kind: 'done',
        key: item.exercise.nameNorm,
        exerciseOrder: item.exerciseOrder,
        name: item.exercise.name,
        category: item.exercise.category,
        item,
      }),
    ),
    ...planned
      .filter((p) => !doneKeys.has(p.nameNorm))
      .map(
        (plan): PlannedEntry => ({
          kind: 'planned',
          key: plan.nameNorm,
          exerciseOrder: plan.exerciseOrder,
          name: plan.name,
          category: plan.category,
          plan,
        }),
      ),
  ]
  return entries.sort((a, b) => a.exerciseOrder - b.exerciseOrder)
}

/** pt-BR message for a business-rule failure of the plan layer. */
export function planErrorMessage(error: PlanError, name = ''): string {
  switch (error.code) {
    case 'empty_name':
      return 'Informe o nome do exercício.'
    case 'duplicate':
      return `${name || 'Este exercício'} já está no treino de hoje.`
    case 'day_limit':
      return 'Limite de 20 exercícios no treino de hoje.'
    case 'invalid_reps':
      return 'Informe as repetições (1 a 999).'
    case 'invalid_weight':
      return 'Informe a carga em kg (0 a 999,99).'
    case 'set_limit':
      return 'Máximo de 10 séries neste exercício.'
    case 'slot_changed':
      return 'O treino mudou. Abra o exercício de novo para registrar a série.'
  }
}
