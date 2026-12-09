import 'fake-indexeddb/auto'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { showConfirmDialog } from 'vant'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissFlash, useFlash } from '@/composables/useFlash'
import { db } from '@/db/dexie'
import { listDay, saveExercise } from '@/db/repositories'
import DayCard from './DayCard.vue'

vi.mock('vant', () => ({ showConfirmDialog: vi.fn() }))
const confirmDialog = vi.mocked(showConfirmDialog)

const SUPINO = { id: 'ex-supino', name: 'Supino reto', nameNorm: 'supino reto', category: 'peito' as const }
const ROSCA = { id: 'ex-rosca', name: 'Rosca direta', nameNorm: 'rosca direta', category: 'biceps' as const }
const SEED_AT = '2026-12-01T10:00:00.000Z'

async function seed(withRosca: boolean) {
  await saveExercise({
    exercise: SUPINO,
    workout: { id: 'wk-1', date: '2026-12-01' },
    exerciseOrder: 0,
    sets: [
      { id: 's1', setNumber: 1, reps: 12, weightKg: 20 },
      { id: 's2', setNumber: 2, reps: 10, weightKg: 20 },
      { id: 's3', setNumber: 3, reps: 8, weightKg: 22.5 },
    ],
    now: SEED_AT,
  })
  if (withRosca) {
    await saveExercise({
      exercise: ROSCA,
      workout: { id: 'wk-1', date: '2026-12-01' },
      exerciseOrder: 1,
      sets: [{ id: 'r1', setNumber: 1, reps: 10, weightKg: 12 }],
      now: SEED_AT,
    })
  }
  await db.outbox.clear()
}

async function mountCard(): Promise<VueWrapper> {
  const day = await listDay('wk-1')
  if (!day) throw new Error('no day')
  const wrapper = mount(DayCard, { props: { day }, attachTo: document.body })
  await wrapper.get('.day__head').trigger('click')
  return wrapper
}

const pencil = (w: VueWrapper, name: string) => w.get(`button[aria-label="Editar séries de ${name}"]`)
const text = (w: VueWrapper, label: string) => w.findAll('button').find((b) => b.text() === label)!
const flashMessage = () => useFlash().current.value?.message
const activeSets = async () =>
  (await db.sets.toArray()).filter((s) => s.deletedAt === null).sort((a, b) => a.id.localeCompare(b.id))

async function settle() {
  // fake-indexeddb completes on timers, so give the whole persist chain real time to finish.
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 80))
  await flushPromises()
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  confirmDialog.mockReset()
  confirmDialog.mockResolvedValue('confirm' as never)
})
afterEach(() => dismissFlash())

describe('DayCard editing (B-39)', () => {
  it('shows a pencil per exercise and opens the editor in place of the sets line', async () => {
    await seed(true)
    const wrapper = await mountCard()
    expect(wrapper.findAll('.day__edit')).toHaveLength(2)
    expect(wrapper.findAll('.day__sets').map((s) => s.text())).toEqual(['12×20 · 10×20 · 8×22,5', '10×12'])

    await pencil(wrapper, 'Supino reto').trigger('click')
    expect(wrapper.find('fieldset legend').text()).toBe('Supino reto')
    expect(wrapper.findAll('.day__sets').map((s) => s.text())).toEqual(['10×12'])
    wrapper.unmount()
  })

  it('Cancelar closes the editor, writes nothing and returns focus to the pencil', async () => {
    await seed(false)
    const wrapper = await mountCard()
    await pencil(wrapper, 'Supino reto').trigger('click')
    await wrapper.get('input[aria-label="Repetições da série 1"]').setValue('15')
    await text(wrapper, 'Cancelar').trigger('click')
    await flushPromises()

    expect(wrapper.find('fieldset').exists()).toBe(false)
    expect(document.activeElement).toBe(pencil(wrapper, 'Supino reto').element)
    expect(await db.outbox.count()).toBe(0)
    expect((await db.sets.get('s1'))?.reps).toBe(12)
    wrapper.unmount()
  })

  it('saves an edit: only the changed set is queued, flash with Desfazer, "changed" emitted', async () => {
    await seed(false)
    const wrapper = await mountCard()
    await pencil(wrapper, 'Supino reto').trigger('click')
    await wrapper.get('input[aria-label="Carga da série 2 em kg"]').setValue('25')
    await text(wrapper, 'Salvar').trigger('click')
    await settle()

    expect((await db.sets.get('s2'))?.weightKg).toBe(25)
    expect((await db.outbox.toArray()).map((e) => e.entityId)).toEqual(['s2'])
    expect(flashMessage()).toBe('Séries de Supino reto atualizadas.')
    expect(useFlash().current.value?.action?.label).toBe('Desfazer')
    expect(wrapper.emitted('changed')).toHaveLength(1)
    expect(wrapper.find('fieldset').exists()).toBe(false)
    expect(confirmDialog).not.toHaveBeenCalled()

    await useFlash().runAction()
    expect((await db.sets.get('s2'))?.weightKg).toBe(20)
    expect(wrapper.emitted('changed')).toHaveLength(2)
    wrapper.unmount()
  })

  it('removing one set needs no dialog: "Série removida." and the rest is renumbered', async () => {
    await seed(false)
    const wrapper = await mountCard()
    await pencil(wrapper, 'Supino reto').trigger('click')
    await wrapper.get('button[aria-label="Remover série 1"]').trigger('click')
    await text(wrapper, 'Salvar').trigger('click')
    await settle()

    expect(confirmDialog).not.toHaveBeenCalled()
    expect(flashMessage()).toBe('Série removida.')
    expect((await activeSets()).map((s) => [s.id, s.setNumber])).toEqual([
      ['s2', 1],
      ['s3', 2],
    ])
    wrapper.unmount()
  })

  it('removing every set asks for confirmation, mentioning the history when the day empties', async () => {
    await seed(false)
    const wrapper = await mountCard()
    await pencil(wrapper, 'Supino reto').trigger('click')
    for (const n of [1, 2, 3]) await wrapper.get(`button[aria-label="Remover série ${n}"]`).trigger('click')
    await text(wrapper, 'Salvar').trigger('click')
    await settle()

    expect(confirmDialog).toHaveBeenCalledTimes(1)
    expect(confirmDialog.mock.calls[0][0]).toMatchObject({
      title: 'Apagar Supino reto de 01/12?',
      message: 'As 3 séries serão removidas. O treino de 01/12 deixará de aparecer no Histórico.',
      confirmButtonText: 'Apagar',
    })
    expect(flashMessage()).toBe('Treino de 01/12 removido do histórico.')
    expect(await activeSets()).toEqual([])
    // D-E5: the workouts row is never deleted.
    expect((await db.workouts.get('wk-1'))?.deletedAt).toBeNull()
    wrapper.unmount()
  })

  it('cancelling the confirmation keeps the editor open and writes nothing', async () => {
    await seed(false)
    confirmDialog.mockRejectedValue('cancel')
    const wrapper = await mountCard()
    await pencil(wrapper, 'Supino reto').trigger('click')
    for (const n of [1, 2, 3]) await wrapper.get(`button[aria-label="Remover série ${n}"]`).trigger('click')
    await text(wrapper, 'Salvar').trigger('click')
    await settle()

    expect(await activeSets()).toHaveLength(3)
    expect(await db.outbox.count()).toBe(0)
    expect(wrapper.find('fieldset').exists()).toBe(true)
    expect(flashMessage()).toBeUndefined()
    wrapper.unmount()
  })

  it('"Apagar exercício deste dia" on a day with other exercises: no history warning, exercise row stays', async () => {
    await seed(true)
    const wrapper = await mountCard()
    await pencil(wrapper, 'Supino reto').trigger('click')
    await text(wrapper, 'Apagar exercício deste dia').trigger('click')
    await settle()

    expect(confirmDialog.mock.calls[0][0]).toMatchObject({
      title: 'Apagar Supino reto de 01/12?',
      message: 'As 3 séries serão removidas.',
    })
    expect(flashMessage()).toBe('Supino reto removido de 01/12.')
    expect((await activeSets()).map((s) => s.id)).toEqual(['r1'])
    expect((await db.exercises.get(SUPINO.id))?.deletedAt).toBeNull()

    await useFlash().runAction()
    expect(await activeSets()).toHaveLength(4)
    wrapper.unmount()
  })

  it('opening another editor with pending changes asks before discarding', async () => {
    await seed(true)
    const wrapper = await mountCard()
    await pencil(wrapper, 'Supino reto').trigger('click')
    await wrapper.get('input[aria-label="Repetições da série 1"]').setValue('15')

    confirmDialog.mockRejectedValueOnce('cancel')
    await pencil(wrapper, 'Rosca direta').trigger('click')
    await flushPromises()
    expect(confirmDialog.mock.calls[0][0]).toMatchObject({ title: 'Descartar alterações?' })
    expect(wrapper.find('fieldset legend').text()).toBe('Supino reto')

    await pencil(wrapper, 'Rosca direta').trigger('click')
    await flushPromises()
    expect(wrapper.find('fieldset legend').text()).toBe('Rosca direta')
    wrapper.unmount()
  })

  it('opening another editor without changes switches straight away', async () => {
    await seed(true)
    const wrapper = await mountCard()
    await pencil(wrapper, 'Supino reto').trigger('click')
    await pencil(wrapper, 'Rosca direta').trigger('click')
    await flushPromises()
    expect(confirmDialog).not.toHaveBeenCalled()
    expect(wrapper.find('fieldset legend').text()).toBe('Rosca direta')
    wrapper.unmount()
  })

  it('a persistence failure keeps the editor open with the typed values and an error', async () => {
    await seed(false)
    const wrapper = await mountCard()
    await pencil(wrapper, 'Supino reto').trigger('click')
    await wrapper.get('input[aria-label="Repetições da série 1"]').setValue('15')
    const spy = vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('disk full'))
    await text(wrapper, 'Salvar').trigger('click')
    await settle()
    spy.mockRestore()

    expect(wrapper.get('[role="alert"]').text()).toBe('Não foi possível salvar. Tente de novo.')
    expect(wrapper.get<HTMLInputElement>('input[aria-label="Repetições da série 1"]').element.value).toBe('15')
    expect(wrapper.emitted('changed')).toBeUndefined()
    expect(flashMessage()).toBeUndefined()
    wrapper.unmount()
  })
})
