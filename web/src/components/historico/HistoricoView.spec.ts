import 'fake-indexeddb/auto'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db/dexie'
import { saveExercise } from '@/db/repositories'
import { addDays } from '@/domain/dates'
import HistoricoView from '@/views/HistoricoView.vue'

const SUPINO = { id: 'ex-supino', name: 'Supino reto', nameNorm: 'supino reto', category: 'peito' as const }
const ROSCA = { id: 'ex-rosca', name: 'Rosca direta', nameNorm: 'rosca direta', category: 'biceps' as const }

describe('Histórico (B-18): filtros e expandir a partir do Dexie', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0))
    await db.delete()
    await db.open()
    await saveExercise({
      exercise: SUPINO,
      workout: { id: 'wk-recent', date: '2026-12-07' },
      exerciseOrder: 0,
      sets: [
        { id: 's1', setNumber: 1, reps: 12, weightKg: 20 },
        { id: 's2', setNumber: 2, reps: 10, weightKg: 30 },
      ],
    })
    await saveExercise({
      exercise: ROSCA,
      workout: { id: 'wk-recent', date: '2026-12-07' },
      exerciseOrder: 1,
      sets: [{ id: 's3', setNumber: 1, reps: 8, weightKg: 12.5 }],
    })
    await saveExercise({
      exercise: ROSCA,
      workout: { id: 'wk-old', date: '2026-11-20' },
      exerciseOrder: 0,
      sets: [{ id: 's4', setNumber: 1, reps: 10, weightKg: 10 }],
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('filtra por período e expande o dia', async () => {
    const wrapper = mount(HistoricoView)

    // 7 dias (padrão): só o treino recente.
    await vi.waitFor(() => expect(wrapper.findAll('.day')).toHaveLength(1))
    let cards = wrapper.findAll('.day')
    expect(cards).toHaveLength(1)
    expect(cards[0].find('.day__title').text()).toBe('Treino de peito e bíceps')
    expect(cards[0].find('.day__subtitle').text()).toBe('Seg, 07 dez · 2 exercícios · 3 séries')

    // Expandir: um item por exercício com a linha de séries.
    expect(cards[0].find('.day__exercises').exists()).toBe(false)
    await cards[0].find('.day__head').trigger('click')
    const items = cards[0].findAll('.day__exercise').map((li) => li.text())
    expect(items).toEqual(['Supino reto12×20 · 10×30', 'Rosca direta8×12,5'])

    // 30 dias: o treino antigo aparece depois do recente.
    const chips = wrapper.findAll('.chip')
    await chips[1].trigger('click')
    await vi.waitFor(() => expect(wrapper.findAll('.day')).toHaveLength(2))
    cards = wrapper.findAll('.day')
    expect(cards.map((c) => c.find('.day__subtitle').text())).toEqual([
      'Seg, 07 dez · 2 exercícios · 3 séries',
      'Sex, 20 nov · 1 exercício · 1 série',
    ])

    // Vazio.
    await db.sets.clear()
    await chips[2].trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Nenhum treino nesse período.'))
    expect(wrapper.findAll('.day')).toHaveLength(0)
    wrapper.unmount()
  })

  it('carrega a próxima página e atualiza as linhas antigas após o pull', async () => {
    for (let index = 0; index < 30; index += 1) {
      const date = addDays('2026-11-19', -index)
      await saveExercise({
        exercise: ROSCA, workout: { id: date, date }, exerciseOrder: 0,
        sets: [{ id: `set-${index}`, setNumber: 1, reps: 10, weightKg: 10 }],
      })
    }
    const wrapper = mount(HistoricoView)
    await wrapper.findAll('.chip')[2].trigger('click')
    await vi.waitFor(() => expect(wrapper.findAll('.day')).toHaveLength(24))
    await wrapper.get('.more').trigger('click')
    await vi.waitFor(() => expect(wrapper.findAll('.day')).toHaveLength(32))
    expect(wrapper.find('.more').exists()).toBe(false)
    await db.sets.update('set-29', { deletedAt: '2026-12-07T15:00:00.000Z' })
    await vi.waitFor(() => expect(wrapper.findAll('.day')).toHaveLength(31))
    wrapper.unmount()
  })

  it('preserva o rascunho e recusa salvar sobre séries alteradas durante a edição', async () => {
    const wrapper = mount(HistoricoView)
    await vi.waitFor(() => expect(wrapper.findAll('.day')).toHaveLength(1))
    await wrapper.get('.day__head').trigger('click')
    await wrapper.findAll('.day__edit')[0].trigger('click')
    const input = wrapper.get<HTMLInputElement>('[aria-label="Carga da série 1 em kg"]')
    await input.setValue('25')
    await db.sets.update('s1', { weightKg: 24, updatedAt: '2026-12-07T15:30:00.000Z' })
    expect(input.element.value).toBe('25')
    const save = wrapper.findAll('button').find((button) => button.text() === 'Salvar')!
    await save.trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('As séries mudaram durante a edição.'))
    expect((await db.sets.get('s1'))?.weightKg).toBe(24)
    expect(input.element.value).toBe('25')
    wrapper.unmount()
  })
})
