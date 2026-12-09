// @vitest-environment node
import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { exportFilename, renderExport, type ExportDays } from '@/export/markdown'
import { FIXTURES_DIR, loadWorkoutsFixture, readFixtureBytes } from '@/testing/sharedFixtures'

const USER_ID = 'user-1'
const SINGLE = 'workouts_2026-12-07.json'
const MULTI = 'workouts_multi.json'
const EDITED = 'workouts_edited.json'

/** Same table as `CASES` in `backend/tests/test_export.py`. */
const CASES: { exportName: string; workouts: string; today: string; days: ExportDays }[] = [
  { exportName: 'export_single_days1.md', workouts: SINGLE, today: '2026-12-07', days: 1 },
  { exportName: 'export_multi_days1.md', workouts: MULTI, today: '2026-12-07', days: 1 },
  { exportName: 'export_multi_days3.md', workouts: MULTI, today: '2026-12-07', days: 3 },
  { exportName: 'export_multi_days7.md', workouts: MULTI, today: '2026-12-07', days: 7 },
  { exportName: 'export_multi_empty_day.md', workouts: MULTI, today: '2026-12-08', days: 1 },
  { exportName: 'export_multi_empty_period.md', workouts: MULTI, today: '2026-12-20', days: 3 },
  // B-40: workouts_multi.json after editing the History (backend/tests/test_history_edit.py).
  { exportName: 'export_edited_days3.md', workouts: EDITED, today: '2026-12-05', days: 3 },
  { exportName: 'export_edited_days7.md', workouts: EDITED, today: '2026-12-07', days: 7 },
]

describe('renderExport (shared/fixtures/export_*.md)', () => {
  it('covers every export fixture on disk', () => {
    const onDisk = readdirSync(FIXTURES_DIR)
      .filter((name) => name.startsWith('export_') && name.endsWith('.md'))
      .sort()
    expect(onDisk).toEqual(CASES.map((c) => c.exportName).sort())
  })

  it.each(CASES.map((c) => [c.exportName, c] as const))('%s byte for byte', (_, c) => {
    const { workouts, facts } = loadWorkoutsFixture(c.workouts, USER_ID)
    const text = renderExport(workouts, facts, c.today, c.days)
    const expected = readFixtureBytes(c.exportName)
    expect(text).toBe(expected.toString('utf-8'))
    expect(Buffer.from(text, 'utf-8').equals(expected)).toBe(true)
  })

  it('ends with exactly one LF and has no CR', () => {
    const { workouts, facts } = loadWorkoutsFixture(MULTI, USER_ID)
    const text = renderExport(workouts, facts, '2026-12-07', 7)
    expect(text).not.toContain('\r')
    expect(text.endsWith('\n') && !text.endsWith('\n\n')).toBe(true)
  })

  it('does not depend on the order of the workouts', () => {
    const { workouts, facts } = loadWorkoutsFixture(MULTI, USER_ID)
    const reversed = renderExport([...workouts].reverse(), [...facts].reverse(), '2026-12-07', 7)
    expect(reversed).toBe(readFixtureBytes('export_multi_days7.md').toString('utf-8'))
  })

  it('rejects unsupported days', () => {
    expect(() => renderExport([], [], '2026-12-07', 2 as ExportDays)).toThrow(RangeError)
  })
})

describe('exportFilename', () => {
  it.each<[string, ExportDays, string]>([
    ['2026-12-07', 1, 'treino-2026-12-07.md'],
    ['2026-12-07', 7, 'treinos-2026-12-01_07.md'],
    ['2026-12-03', 3, 'treinos-2026-12-01_03.md'],
    ['2026-12-02', 7, 'treinos-2026-11-26_2026-12-02.md'],
  ])('%s, %d days → %s', (today, days, name) => {
    expect(exportFilename(today, days)).toBe(name)
  })
})
