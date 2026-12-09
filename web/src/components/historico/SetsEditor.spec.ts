import 'fake-indexeddb/auto'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db/dexie'
import { listDay, saveExercise } from '@/db/repositories'
import type { DayExercise } from '@/db/types'
import SetsEditor from './SetsEditor.vue'

const SUPINO = { id: 'ex-supino', name: 'Supino reto', nameNorm: 'supino reto', category: 'peito' as const }

type Row = [id: string, reps: number, kg: number]

async function seedDay(workoutId: string, date: string, rows: Row[], order = 0) {
  await saveExercise({
    exercise: SUPINO,
    workout: { id: workoutId, date },
    exerciseOrder: order,
    sets: rows.map(([id, reps, weightKg], i) => ({ id, setNumber: i + 1, reps, weightKg })),
    now: '2026-12-01T10:00:00.000Z',
  })
}

async function loadItem(workoutId: string): Promise<DayExercise> {
  const day = await listDay(workoutId)
  if (!day) throw new Error('no day')
  return day.exercises[0]
}

async function mountEditor(workoutId: string, props: { saving?: boolean; saveError?: string } = {}) {
  const wrapper = mount(SetsEditor, {
    props: { item: await loadItem(workoutId), ...props },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

const repsInput = (w: VueWrapper, n: number) =>
  w.get<HTMLInputElement>(`input[aria-label="Repetições da série ${n}"]`)
const kgInput = (w: VueWrapper, n: number) =>
  w.get<HTMLInputElement>(`input[aria-label="Carga da série ${n} em kg"]`)
const saveButton = (w: VueWrapper) =>
  w.findAll('button').find((b) => b.text() === 'Salvar')!
const buttonByText = (w: VueWrapper, text: string) =>
  w.findAll('button').find((b) => b.text() === text)!

beforeEach(async () => {
  await db.delete()
  await db.open()
  await seedDay('wk-1', '2026-12-01', [
    ['s1', 12, 20],
    ['s2', 10, 20],
    ['s3', 8, 22.5],
  ])
})

describe('SetsEditor (B-39)', () => {
  it('renders a fieldset with the exercise legend and one row per set', async () => {
    const wrapper = await mountEditor('wk-1')
    expect(wrapper.get('legend').text()).toBe('Supino reto')
    expect(wrapper.findAll('.editor__row')).toHaveLength(3)
    expect([1, 2, 3].map((n) => [repsInput(wrapper, n).element.value, kgInput(wrapper, n).element.value])).toEqual([
      ['12', '20'],
      ['10', '20'],
      ['8', '22,5'],
    ])
    expect(repsInput(wrapper, 1).attributes('inputmode')).toBe('numeric')
    expect(kgInput(wrapper, 1).attributes('inputmode')).toBe('decimal')
    expect(wrapper.find('button[aria-label="Remover série 2"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('Salvar starts disabled and follows the dirty state (reverting a value turns it off)', async () => {
    const wrapper = await mountEditor('wk-1')
    expect(saveButton(wrapper).attributes('disabled')).toBeDefined()

    await repsInput(wrapper, 1).setValue('13')
    expect(saveButton(wrapper).attributes('disabled')).toBeUndefined()
    expect(wrapper.emitted('dirty-change')?.at(-1)).toEqual([true])

    await repsInput(wrapper, 1).setValue('12')
    expect(saveButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.emitted('dirty-change')?.at(-1)).toEqual([false])
    wrapper.unmount()
  })

  it('emits only the changed sets, accepting a comma as decimal separator', async () => {
    const wrapper = await mountEditor('wk-1')
    await kgInput(wrapper, 2).setValue('25,5')
    await repsInput(wrapper, 3).setValue('9')
    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.emitted('save')).toEqual([
      [{ edits: [{ id: 's2', reps: 10, weightKg: 25.5 }, { id: 's3', reps: 9, weightKg: 22.5 }], removeIds: [] }],
    ])
    wrapper.unmount()
  })

  it('removing a set strikes the row with a local Desfazer; nothing is emitted until Salvar', async () => {
    const wrapper = await mountEditor('wk-1')
    await wrapper.get('button[aria-label="Remover série 2"]').trigger('click')

    const struck = wrapper.get('s')
    expect(struck.text()).toBe('10 reps 20 kg')
    expect(wrapper.find('input[aria-label="Repetições da série 2"]').exists()).toBe(false)
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(saveButton(wrapper).attributes('disabled')).toBeUndefined()

    await saveButton(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.emitted('save')).toEqual([[{ edits: [], removeIds: ['s2'] }]])
    wrapper.unmount()
  })

  it('the local Desfazer brings the row back and turns Salvar off again', async () => {
    const wrapper = await mountEditor('wk-1')
    await wrapper.get('button[aria-label="Remover série 2"]').trigger('click')
    await buttonByText(wrapper, 'Desfazer').trigger('click')

    expect(wrapper.find('s').exists()).toBe(false)
    expect(repsInput(wrapper, 2).element.value).toBe('10')
    expect(saveButton(wrapper).attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('invalid values show the inline error, mark the field, focus it and emit nothing', async () => {
    const wrapper = await mountEditor('wk-1')
    await repsInput(wrapper, 2).setValue('0')
    await kgInput(wrapper, 3).setValue('abc')
    await saveButton(wrapper).trigger('click')
    await flushPromises()

    const alerts = wrapper.findAll('[role="alert"]').map((a) => a.text())
    expect(alerts).toEqual(['Informe as repetições (1 a 999).', 'Informe a carga em kg (0 a 999,99).'])
    expect(repsInput(wrapper, 2).attributes('aria-invalid')).toBe('true')
    expect(kgInput(wrapper, 3).attributes('aria-invalid')).toBe('true')
    expect(repsInput(wrapper, 1).attributes('aria-invalid')).toBe('false')
    expect(document.activeElement).toBe(repsInput(wrapper, 2).element)
    expect(wrapper.emitted('save')).toBeUndefined()
    wrapper.unmount()
  })

  it('errors clear once the values are fixed and saved', async () => {
    const wrapper = await mountEditor('wk-1')
    await repsInput(wrapper, 1).setValue('1000')
    await saveButton(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)

    await repsInput(wrapper, 1).setValue('11')
    await saveButton(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.emitted('save')).toHaveLength(1)
    wrapper.unmount()
  })

  it('a removed row is not validated', async () => {
    const wrapper = await mountEditor('wk-1')
    await repsInput(wrapper, 2).setValue('0')
    await wrapper.get('button[aria-label="Remover série 2"]').trigger('click')
    await saveButton(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.emitted('save')).toEqual([[{ edits: [], removeIds: ['s2'] }]])
    wrapper.unmount()
  })

  it('Cancelar and "Apagar exercício deste dia" emit their events', async () => {
    const wrapper = await mountEditor('wk-1')
    await buttonByText(wrapper, 'Cancelar').trigger('click')
    await buttonByText(wrapper, 'Apagar exercício deste dia').trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('delete-exercise')).toHaveLength(1)
    wrapper.unmount()
  })

  it('saving disables the whole fieldset; a save error is announced', async () => {
    const wrapper = await mountEditor('wk-1', { saving: true, saveError: 'Não foi possível salvar. Tente de novo.' })
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined()
    expect(saveButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.get('[role="alert"]').text()).toBe('Não foi possível salvar. Tente de novo.')
    wrapper.unmount()
  })

  it('scrolls the focused field into view (keyboard must not cover it)', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const wrapper = await mountEditor('wk-1')
    await repsInput(wrapper, 1).trigger('focus')
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
    wrapper.unmount()
  })
})

describe('SetsEditor: "RP atual" trophy', () => {
  const trophies = (w: VueWrapper) => w.findAll('.editor__pr')

  it('marks the set that holds the personal record', async () => {
    const wrapper = await mountEditor('wk-1')
    await vi.waitFor(() => expect(trophies(wrapper)).toHaveLength(1))
    const line = trophies(wrapper)[0].element.closest('.editor__line') as HTMLElement
    expect(line.querySelector('.editor__number')?.textContent).toBe('3')
    expect(trophies(wrapper)[0].text()).toContain('RP atual')
    wrapper.unmount()
  })

  it('looks at the whole history: no trophy here when the record is on another day', async () => {
    await seedDay('wk-2', '2026-12-05', [['t1', 5, 60]])
    const wrapper = await mountEditor('wk-1')
    expect(trophies(wrapper)).toHaveLength(0)
    wrapper.unmount()
  })

  it('on a tie inside the slot the trophy goes to the earliest set (regression)', async () => {
    // The id order is the opposite of the set order: row 2 would win a plain id tie-break.
    await seedDay('wk-3', '2026-12-02', [
      ['z-first', 10, 30],
      ['a-second', 10, 30],
      ['m-third', 8, 30],
    ])
    const wrapper = await mountEditor('wk-3')
    await vi.waitFor(() => expect(trophies(wrapper)).toHaveLength(1))
    const marked = trophies(wrapper).map((t) =>
      (t.element.closest('.editor__line') as HTMLElement).querySelector('.editor__number')?.textContent,
    )
    expect(marked).toEqual(['1'])
    wrapper.unmount()
  })

  it('on a tie across days the earlier day keeps the trophy', async () => {
    await seedDay('wk-2', '2026-12-05', [['t1', 8, 22.5]]) // same weight and reps as set 3 of wk-1
    const later = await mountEditor('wk-2')
    expect(trophies(later)).toHaveLength(0)
    later.unmount()
    const earlier = await mountEditor('wk-1')
    await vi.waitFor(() => expect(trophies(earlier)).toHaveLength(1))
    earlier.unmount()
  })

  it('hides the trophy while its set is marked as removed', async () => {
    const wrapper = await mountEditor('wk-1')
    await vi.waitFor(() => expect(trophies(wrapper)).toHaveLength(1))
    await wrapper.get('button[aria-label="Remover série 3"]').trigger('click')
    expect(trophies(wrapper)).toHaveLength(0)
    wrapper.unmount()
  })

  it('ignores deleted sets when electing the record', async () => {
    await db.sets.update('s3', { deletedAt: '2026-12-02T00:00:00.000Z' })
    const item = await loadItem('wk-1')
    expect(item.sets).toHaveLength(2)
    const wrapper = mount(SetsEditor, { props: { item }, attachTo: document.body })
    await vi.waitFor(() => expect(trophies(wrapper)).toHaveLength(1))
    const marked = trophies(wrapper).map((t) =>
      (t.element.closest('.editor__line') as HTMLElement).querySelector('.editor__number')?.textContent,
    )
    // 20 kg x 12 beats 20 kg x 10.
    expect(marked).toEqual(['1'])
    wrapper.unmount()
  })
})
