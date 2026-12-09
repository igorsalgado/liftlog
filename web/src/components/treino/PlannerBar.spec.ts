import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import PlannerBar from './PlannerBar.vue'

describe('PlannerBar', () => {
  it('offers all supported categories and submits the selected one', async () => {
    const submit = vi.fn(async () => true)
    const wrapper = mount(PlannerBar, {
      props: { exercises: [], taken: new Set<string>(), category: 'peito', submit },
    })
    expect(wrapper.findAll('option').map((option) => option.text())).toEqual([
      'Bíceps', 'Tríceps', 'Ombro', 'Costas', 'Quadríceps', 'Posterior de coxa', 'Glúteos', 'Panturrilhas', 'Peito',
    ])

    await wrapper.get('input').setValue('Mesa flexora')
    await wrapper.get('select').setValue('posterior')
    expect(wrapper.emitted('update:category')).toEqual([['posterior']])
    await wrapper.setProps({ category: 'posterior' })
    await wrapper.get('form').trigger('submit')

    expect(submit).toHaveBeenCalledWith({ name: 'Mesa flexora', category: 'posterior' })
  })

  it('keeps what was typed while the previous exercise was still being saved', async () => {
    let finish: (ok: boolean) => void = () => {}
    const submit = () => new Promise<boolean>((resolve) => (finish = resolve))
    const wrapper = mount(PlannerBar, {
      props: { exercises: [], taken: new Set<string>(), category: 'peito', submit },
    })
    const input = wrapper.get('input')

    await input.setValue('Supino reto')
    await wrapper.get('form').trigger('submit')
    await input.setValue('Supino retoAgachamento')
    finish(true)
    await new Promise((resolve) => setTimeout(resolve))

    expect((input.element as HTMLInputElement).value).toBe('Agachamento')
  })
})
