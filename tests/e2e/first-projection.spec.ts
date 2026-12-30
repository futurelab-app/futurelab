import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { answer, ANSWERS, RESULT, submit } from './starter'

async function expectResult(page: Page, sentence: string) {
  await expect(page.getByText(sentence, { exact: true })).toBeVisible()
  await expect(page.getByText("Before tax · Today's dollars", { exact: true })).toBeVisible()
  await expect(page.getByText('Taxes will make this look worse.', { exact: true })).toBeVisible()
}

test('six answers become a saved projection that survives a reload and a later date', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')

  await submit(page)
  await expect(page.getByText('Enter retirement age.', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Birth month')).toBeFocused()

  await answer(page, ANSWERS)
  await submit(page)
  await expectResult(page, RESULT)

  await page.reload()
  await expectResult(page, RESULT)

  await page.clock.setFixedTime(new Date('2028-06-15T12:00:00'))
  await page.reload()
  await expectResult(page, RESULT)
})

const otherOutcomes = [
  {
    title: 'money that lasts',
    answers: {
      birthMonth: 'January',
      birthYear: '1960',
      retirementAge: '67',
      cash: '100,000',
      investments: '500,000',
      income: '0',
      spending: '24,000',
    },
    sentence: 'Your money lasts until age 95.',
  },
  {
    title: 'a salary that still runs short',
    answers: {
      birthMonth: 'January',
      birthYear: '1992',
      retirementAge: '60',
      cash: '20,000',
      investments: '100,000',
      income: '60,000',
      spending: '36,000',
    },
    sentence: 'Money runs short in March 2074 (age 82), $459,000 in total.',
  },
]

for (const { title, answers, sentence } of otherOutcomes) {
  test(`says the result of ${title}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
    await page.goto('./')

    await answer(page, answers)
    await submit(page)

    await expectResult(page, sentence)
  })
}
