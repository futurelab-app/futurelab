import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

type Answers = {
  birthMonth: string
  birthYear: string
  retirementAge: string
  cash: string
  investments: string
  income: string
  spending: string
}

async function answer(page: Page, answers: Answers) {
  await page.getByLabel('Birth month').selectOption({ label: answers.birthMonth })
  await page.getByLabel('Birth year').fill(answers.birthYear)
  await page.getByLabel('Retirement age').fill(answers.retirementAge)
  await page.getByLabel('Cash balance').fill(answers.cash)
  await page.getByLabel('Investment balance').fill(answers.investments)
  await page.getByLabel('Yearly income before tax').fill(answers.income)
  await page.getByLabel('Yearly spending').fill(answers.spending)
}

const submit = (page: Page) => page.getByRole('button', { name: 'Show my projection' }).click()

async function expectResult(page: Page, sentence: string) {
  await expect(page.getByText(sentence, { exact: true })).toBeVisible()
  await expect(page.getByText("Before tax · Today's dollars", { exact: true })).toBeVisible()
}

test('six answers become a saved projection that survives a reload and a later date', async ({ page }) => {
  const sentence = 'Money runs short in December 2028 (age 68), $313,000 in total.'
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')

  await submit(page)
  await expect(page.getByText('Enter retirement age.', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Birth month')).toBeFocused()

  await answer(page, {
    birthMonth: 'January',
    birthYear: '1960',
    retirementAge: '67',
    cash: '24,000',
    investments: '0',
    income: '0',
    spending: '12,000',
  })
  await submit(page)
  await expectResult(page, sentence)

  await page.reload()
  await expectResult(page, sentence)

  await page.clock.setFixedTime(new Date('2028-06-15T12:00:00'))
  await page.reload()
  await expectResult(page, sentence)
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
