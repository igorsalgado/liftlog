import { mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { expect, it } from 'vitest'
import type { ExerciseRecord } from '@/db/types'
import type { Category } from '@/domain/categories'
import ExerciseFields from './ExerciseFields.vue'

const exercises: ExerciseRecord[] = [
  { id: 'chest', name: 'Supino reto', nameNorm: 'supino reto', category: 'peito', updatedAt: '', deletedAt: null },
  { id: 'legs', name: 'Agachamento livre', nameNorm: 'agachamento livre', category: 'quadriceps', updatedAt: '', deletedAt: null },
  { id: 'extension', name: 'Cadeira extensora', nameNorm: 'cadeira extensora', category: 'quadriceps', updatedAt: '', deletedAt: null },
]

it('filters recent titles by category, keeps the planner exclusions and supports keyboard selection', async () => {
  const category = ref<Category>('peito')
  const name = ref('')
  const wrapper = mount(defineComponent({
    components: { ExerciseFields },
    setup: () => ({ name, category, exercises, taken: new Set(['cadeira extensora']), pick: (row: ExerciseRecord) => { name.value = row.name } }),
    template: '<ExerciseFields v-model:name="name" v-model:category="category" :exercises="exercises" :taken="taken" @pick="pick" />',
  }))
  const input = wrapper.get('[role="combobox"]')
  await input.trigger('focus')
  expect(wrapper.findAll('[role="option"]').map((row) => row.text())).toEqual(['Supino reto'])
  await wrapper.get('select').setValue('quadriceps')
  expect(wrapper.get('[role="listbox"]').attributes('aria-label')).toBe('Histórico de Quadríceps')
  expect(wrapper.findAll('[role="option"]').map((row) => row.text())).toEqual(['Agachamento livre'])
  await input.setValue('agacha')
  await input.trigger('keydown', { key: 'ArrowDown' })
  await input.trigger('keydown', { key: 'Enter' })
  expect(name.value).toBe('Agachamento livre')
  expect(input.attributes('aria-expanded')).toBe('false')
  await input.setValue('Leg press novo')
  expect(name.value).toBe('Leg press novo')
  expect(input.attributes('aria-expanded')).toBe('false')
  wrapper.unmount()
})
