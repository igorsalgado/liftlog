import { expect, test } from '@playwright/test'
import { login, seedWorkouts, uniqueEmail } from './helpers'

test('the mobile exercise field shows only history from the selected category', async ({ page }) => {
  await login(page, uniqueEmail('exercise-history'))
  await seedWorkouts(page, [{
    daysAgo: 3,
    exercises: [
      { name: 'Supino reto', category: 'peito', sets: [[8, 25]] },
      { name: 'Agachamento livre', category: 'quadriceps', sets: [[10, 40]] },
    ],
  }])
  const form = page.getByRole('region', { name: 'Exercício atual' })
  const name = form.getByRole('combobox', { name: 'Exercício' })
  await expect(name).not.toBeFocused()
  await form.getByLabel('Categoria').selectOption('quadriceps')
  const history = form.getByRole('listbox', { name: 'Histórico de Quadríceps' })
  await expect(history.getByRole('option')).toHaveText(['Agachamento livre'])
  const [historyBox, repsBox, nameBox] = await Promise.all([
    history.boundingBox(), form.getByLabel('Reps da série 1').boundingBox(), name.boundingBox(),
  ])
  expect(historyBox!.width).toBe(nameBox!.width)
  expect(historyBox!.y + historyBox!.height).toBeLessThan(repsBox!.y)
  await history.getByRole('option', { name: 'Agachamento livre' }).click()
  await expect(name).toHaveValue('Agachamento livre')
  await expect(history).toBeHidden()
  await expect(form.getByLabel('Kg da série 1')).toHaveAttribute('placeholder', '40')
})
