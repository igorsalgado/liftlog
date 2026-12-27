import 'fake-indexeddb/auto'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkoutPlan } from '@/api/workoutPlans'
import WorkoutSuggestionReview from './WorkoutSuggestionReview.vue'

const TODAY = '2026-12-27'
const PLAN: WorkoutPlan = {
  id: '22222222-2222-4222-8222-222222222222',
  status: 'draft',
  source: 'ai',
  schema_version: 1,
  payload: { name: 'Peito e bíceps', exercises: [{ name: 'Supino inclinado', category: 'peito' }] },
  suggested_date: TODAY,
  planned_date: null,
  workout_id: null,
  created_at: '2026-12-27T08:00:00.000Z',
  completed_at: null,
  revision: 1,
}

type Decide = (plan: WorkoutPlan, decision: 'accept' | 'discard') => Promise<void>

function mountReview(decide = vi.fn<Decide>(async () => undefined)) {
  const wrapper = mount(WorkoutSuggestionReview, {
    attachTo: document.body,
    // Same state as the bug report: today is already taken by another workout.
    props: {
      plan: PLAN, userId: '11111111-1111-4111-8111-111111111111', today: TODAY,
      online: true, unavailableDate: TODAY, decide,
    },
  })
  const confirm = wrapper.get<HTMLDialogElement>('dialog dialog')
  const tap = async (scope: '.review__tools' | 'dialog dialog', text: string) => {
    const button = wrapper.get(scope).findAll('button').find((b) => b.text() === text)
    if (!button) throw new Error(`no button "${text}" in ${scope}`)
    await button.trigger('click')
    await flushPromises()
  }
  return { wrapper, confirm, tap, decide }
}

describe('WorkoutSuggestionReview discard', () => {
  // Minimal stand-ins, so the tests do not depend on what jsdom implements for <dialog>.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () {
      if (!this.open) return
      this.open = false
      this.dispatchEvent(new Event('close'))
    }
  })
  afterEach(() => { document.body.innerHTML = '' })

  it('shows Ajustar treino and Descartar side by side, with no "Mais" menu', () => {
    const { wrapper } = mountReview()
    expect(wrapper.get('.review__tools').findAll('button').map((b) => b.text())).toEqual(['Ajustar treino', 'Descartar'])
    expect(wrapper.find('details').exists()).toBe(false)
    wrapper.unmount()
  })

  it('asks in a modal pop-up and Voltar keeps the suggestion', async () => {
    const { wrapper, confirm, tap, decide } = mountReview()
    expect(confirm.element.open).toBe(false)
    await tap('.review__tools', 'Descartar')
    expect(confirm.element.open).toBe(true)
    expect(decide).not.toHaveBeenCalled()

    await tap('dialog dialog', 'Voltar')
    expect(confirm.element.open).toBe(false)
    expect(decide).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toBeUndefined()
    wrapper.unmount()
  })

  it('discards once confirmed, even when the day is already taken', async () => {
    const { wrapper, tap, decide } = mountReview()
    await tap('.review__tools', 'Descartar')
    await tap('dialog dialog', 'Descartar')
    expect(decide).toHaveBeenCalledExactlyOnceWith(PLAN, 'discard')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('closes the pop-up and shows the error in the sheet when discarding fails', async () => {
    const { wrapper, confirm, tap } = mountReview(vi.fn<Decide>(async () => { throw new Error('offline') }))
    await tap('.review__tools', 'Descartar')
    await tap('dialog dialog', 'Descartar')
    expect(confirm.element.open).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain('Não foi possível salvar a alteração')
    expect(wrapper.emitted('close')).toBeUndefined()
    wrapper.unmount()
  })
})
