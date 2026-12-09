import 'fake-indexeddb/auto'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissFlash, useFlash } from '@/composables/useFlash'
import { db } from '@/db/dexie'
import { listPlan, planExercise, registerSet } from '@/db/plan'
import { setMeta } from '@/db/repositories'
import { USER_ID_META_KEY } from '@/db/treinoQueries'
import type { Category } from '@/domain/categories'
import TreinoView from '@/views/TreinoView.vue'
import { localToday } from './format'

const USER = '11111111-1111-4111-8111-111111111111'
const TODAY = localToday()

async function seed(items: Array<[string, Category]>, withSets: string[] = []) {
  await setMeta(USER_ID_META_KEY, USER)
  for (const [name, category] of items) {
    await planExercise({ userId: USER, date: TODAY, name, category })
  }
  for (const name of withSets) {
    const row = (await listPlan(TODAY)).find((p) => p.name === name)!
    await registerSet({
      userId: USER,
      date: TODAY,
      item: { exerciseOrder: row.exerciseOrder, name, category: row.category },
      reps: 10,
      weightKg: 20,
    })
  }
}

async function mountList() {
  const wrapper = mount(TreinoView, { attachTo: document.body })
  await vi.waitFor(() => expect(wrapper.find('li[data-kind]').exists()).toBe(true))
  await flushPromises()
  return wrapper
}

const names = (wrapper: VueWrapper) => wrapper.findAll('.item__name').map((n) => n.text())
const button = (wrapper: VueWrapper, label: string) => wrapper.get(`button[aria-label="${label}"]`)
const organizeToggle = (wrapper: VueWrapper) => wrapper.get('.treino__organize')

describe('Treino organize mode (US-2)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
  })
  afterEach(() => dismissFlash())

  it('shows move/remove only on planned-empty items, with accessible labels', async () => {
    await seed(
      [
        ['Supino reto', 'peito'],
        ['Desenvolvimento', 'ombro'],
        ['Rosca direta', 'biceps'],
      ],
      ['Supino reto'],
    )
    const wrapper = await mountList()
    await organizeToggle(wrapper).trigger('click')

    expect(organizeToggle(wrapper).text()).toBe('Concluir')
    expect(wrapper.text()).toContain('Já tem séries')
    expect(wrapper.find('button[aria-label="Mover Supino reto para cima"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Remover Supino reto do plano"]').exists()).toBe(false)
    expect(wrapper.findAll('.item__toggle').every((b) => b.attributes('disabled') !== undefined)).toBe(true)
    // Done items never move: Desenvolvimento is the first planned one.
    expect(button(wrapper, 'Mover Desenvolvimento para cima').attributes('disabled')).toBeDefined()
    expect(button(wrapper, 'Mover Desenvolvimento para baixo').attributes('disabled')).toBeUndefined()
    expect(button(wrapper, 'Mover Rosca direta para baixo').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('moves a planned item, updates the title order and announces it', async () => {
    await seed([
      ['Supino reto', 'peito'],
      ['Desenvolvimento', 'ombro'],
    ])
    const wrapper = await mountList()
    expect(wrapper.get('h1').text()).toBe('Treino de peito e ombro')
    await organizeToggle(wrapper).trigger('click')

    await button(wrapper, 'Mover Desenvolvimento para cima').trigger('click')
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Desenvolvimento', 'Supino reto']))
    expect(wrapper.get('h1').text()).toBe('Treino de ombro e peito')
    expect(wrapper.get('[aria-live="polite"]').text()).toBe(
      'Desenvolvimento movido para a posição 1 de 2.',
    )
    wrapper.unmount()
  })

  it('removes a planned item with a flash and Desfazer puts it back in the same position', async () => {
    await seed([
      ['Supino reto', 'peito'],
      ['Crucifixo', 'peito'],
      ['Rosca direta', 'biceps'],
    ])
    const wrapper = await mountList()
    await organizeToggle(wrapper).trigger('click')
    await button(wrapper, 'Remover Crucifixo do plano').trigger('click')
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Supino reto', 'Rosca direta']))
    expect(useFlash().current.value?.message).toBe('Crucifixo removido do plano.')
    expect(useFlash().current.value?.action?.label).toBe('Desfazer')

    await useFlash().runAction()
    await vi.waitFor(() =>
      expect(names(wrapper)).toEqual(['Supino reto', 'Crucifixo', 'Rosca direta']),
    )
    wrapper.unmount()
  })

  it('leaves the mode with Concluir and on its own when no planned item is left', async () => {
    await seed([['Supino reto', 'peito']])
    const wrapper = await mountList()
    await organizeToggle(wrapper).trigger('click')
    await organizeToggle(wrapper).trigger('click')
    expect(wrapper.find('button[aria-label="Remover Supino reto do plano"]').exists()).toBe(false)

    await organizeToggle(wrapper).trigger('click')
    await button(wrapper, 'Remover Supino reto do plano').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.treino__organize').exists()).toBe(false))
    expect(wrapper.find('li[data-kind]').exists()).toBe(false)
    wrapper.unmount()
  })
})
