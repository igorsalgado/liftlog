/**
 * Markdown export of the workouts of a period (docs/EXPORT.md). Byte-for-byte contract,
 * checked against every `shared/fixtures/export_*.md`.
 * Mirror of `backend/app/services/export_md.py`; pure, works offline.
 */
import { CATEGORIES, CATEGORY_LABELS, capitalize, type Category } from '@/domain/categories'
import { addDays, dayMonth, dayMonthYear, weekday } from '@/domain/dates'
import { recordsBrokenOnDays, type SetFact } from '@/domain/records'
import { formatWeight, toCents } from '@/domain/weight'
import { workoutTitle } from '@/domain/workoutTitle'
import type { ExerciseView, WorkoutView } from '@/domain/workouts'

export const VALID_DAYS = [1, 3, 7, 30, 90] as const
export type ExportDays = (typeof VALID_DAYS)[number]

const TABLE_HEADER = [
  '| Categoria | Exercício | Séries (reps×kg) | Máx. (kg) |',
  '|---|---|---|---|',
] as const
const NO_WORKOUT_DAY = '_Nenhum treino registrado._'
const NO_WORKOUT_PERIOD = '_Nenhum treino no período._'

export function periodStart(today: string, days: ExportDays): string {
  return addDays(today, -(days - 1))
}

/**
 * `treino-{today}.md`; for multiple days `treinos-{start}_{DD}.md` (full date when the
 * period crosses the month).
 */
export function exportFilename(today: string, days: ExportDays): string {
  if (days === 1) return `treino-${today}.md`
  const start = periodStart(today, days)
  const end = start.slice(0, 7) === today.slice(0, 7) ? today.slice(8, 10) : today
  return `treinos-${start}_${end}.md`
}

function escape(text: string): string {
  return text.replaceAll('|', '\\|')
}

function formatSets(exercise: ExerciseView): string {
  const parts = exercise.sets.map((s) => `${s.reps}×${formatWeight(s.weightKg)}`)
  if (parts.length > 1 && new Set(parts).size === 1) return `${parts[0]} ×${parts.length}`
  return parts.join(' · ')
}

function categoriesOf(exercises: readonly ExerciseView[]): Category[] {
  return [...new Set(exercises.map((e) => e.category))]
}

function bracket(categories: Iterable<Category>): string {
  return `[${[...categories].map((c) => CATEGORY_LABELS[c]).join(', ')}]`
}

function topWeight(exercise: ExerciseView): number {
  return exercise.sets.reduce(
    (top, s) => (toCents(s.weightKg) > toCents(top) ? s.weightKg : top),
    exercise.sets[0].weightKg,
  )
}

/** Table + RP line of one day, and how many records the day broke. */
function dayBlock(
  exercises: readonly ExerciseView[],
  broken: ReadonlyMap<string, SetFact> | undefined,
): [string[], number] {
  const lines: string[] = [...TABLE_HEADER]
  for (const exercise of exercises) {
    lines.push(
      `| ${capitalize(CATEGORY_LABELS[exercise.category])} | ${escape(exercise.name)} ` +
        `| ${formatSets(exercise)} | ${formatWeight(topWeight(exercise))} |`,
    )
  }
  const items: string[] = []
  for (const exercise of exercises) {
    const best = broken?.get(exercise.exerciseId)
    if (best !== undefined) {
      items.push(`${escape(exercise.name)} ${formatWeight(best.weightKg)} kg × ${best.reps}`)
    }
  }
  lines.push('', `**RP:** ${items.length > 0 ? items.join(' · ') : '—'}`)
  return [lines, items.length]
}

/** Exercises of each day in `[start, today]`, ascending. Days without sets are absent. */
function exercisesByDay(
  workouts: Iterable<WorkoutView>,
  start: string,
  today: string,
): Map<string, ExerciseView[]> {
  const sorted = [...workouts].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const byDay = new Map<string, ExerciseView[]>()
  for (const workout of sorted) {
    if (start <= workout.date && workout.date <= today && workout.exercises.length > 0) {
      const list = byDay.get(workout.date) ?? []
      list.push(...workout.exercises)
      byDay.set(workout.date, list)
    }
  }
  return byDay
}

/**
 * The Markdown of docs/EXPORT.md, LF line endings and one trailing newline.
 * `facts` holds active history up to `today` for exercises in the selected period.
 */
export function renderExport(
  workouts: Iterable<WorkoutView>,
  facts: readonly SetFact[],
  today: string,
  days: ExportDays,
): string {
  if (!(VALID_DAYS as readonly number[]).includes(days)) {
    throw new RangeError(`days must be one of ${VALID_DAYS.join(', ')}`)
  }
  const start = periodStart(today, days)
  const byDay = exercisesByDay(workouts, start, today)
  const recordsByDay = recordsBrokenOnDays(facts, [...byDay.keys()])

  if (days === 1) {
    const exercises = byDay.get(today)
    if (exercises === undefined) {
      return lines([
        '---',
        `periodo: ${today}`,
        'treinos: 0',
        'categorias: []',
        '---',
        `# Sem treino — ${weekday(today)} ${dayMonthYear(today)}`,
        '',
        NO_WORKOUT_DAY,
      ])
    }
    const [block] = dayBlock(exercises, recordsByDay.get(today))
    const title = workoutTitle(exercises.map((e) => e.category))
    return lines([
      '---',
      `periodo: ${today}`,
      'treinos: 1',
      `categorias: ${bracket(categoriesOf(exercises))}`,
      '---',
      `# ${title} — ${weekday(today)} ${dayMonthYear(today)}`,
      '',
      ...block,
    ])
  }

  const allCategories = new Set<Category>()
  const dayCounts = new Map<Category, number>(CATEGORIES.map((c) => [c, 0]))
  let totalRecords = 0
  const body: string[] = []
  for (const [day, exercises] of byDay) {
    const [block, records] = dayBlock(exercises, recordsByDay.get(day))
    totalRecords += records
    for (const category of categoriesOf(exercises)) {
      dayCounts.set(category, (dayCounts.get(category) ?? 0) + 1)
      allCategories.add(category)
    }
    const title = workoutTitle(exercises.map((e) => e.category))
    body.push(`## ${capitalize(weekday(day))} ${dayMonth(day)} — ${title}`, '', ...block, '')
  }

  const categoriesLine = CATEGORIES.filter((c) => (dayCounts.get(c) ?? 0) > 0)
    .map((c) => `${capitalize(CATEGORY_LABELS[c])} ${dayCounts.get(c)}×`)
    .join(' · ')
  return lines([
    '---',
    `periodo: ${start} a ${today}`,
    `treinos: ${byDay.size}`,
    `categorias: ${bracket(allCategories)}`,
    '---',
    `# Treinos — ${dayMonth(start)} a ${dayMonthYear(today)}`,
    '',
    ...(byDay.size > 0 ? body : [NO_WORKOUT_PERIOD, '']),
    '## Resumo do período',
    '',
    `- Treinos: ${byDay.size}`,
    `- Categorias: ${categoriesLine || '—'}`,
    `- RPs: ${totalRecords}`,
  ])
}

function lines(all: readonly string[]): string {
  return `${all.join('\n')}\n`
}
