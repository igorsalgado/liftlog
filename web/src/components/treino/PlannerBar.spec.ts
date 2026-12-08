import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PlannerBar from './PlannerBar.vue'

describe('PlannerBar', () => {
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
