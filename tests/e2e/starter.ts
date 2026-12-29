import type { Page } from '@playwright/test'
import { createStarterPlan } from '../../src/domain/plan'
import { expect } from './fixtures'

export type Answers = {
  birthMonth: string
  birthYear: string
  retirementAge: string
  cash: string
  investments: string
  income: string
  spending: string
}

// Born January 1960, retiring at 67, with $24,000 in cash and $12,000 of yearly spending.
export const ANSWERS: Answers = {
  birthMonth: 'January',
  birthYear: '1960',
  retirementAge: '67',
  cash: '24,000',
  investments: '0',
  income: '0',
  spending: '12,000',
}
export const RESULT = 'Money runs short in December 2028 (age 68), $313,000 in total.'

/** The plan those answers make in January 2027. */
export function savedPlan() {
  let count = 0
  return createStarterPlan(
    {
      birthMonth: '1960-01',
      retirementAge: 67,
      cashCents: 2_400_000,
      investmentCents: 0,
      yearlyIncomeCents: 0,
      yearlySpendingCents: 1_200_000,
    },
    '2027-01',
    () => `id-${++count}`,
  )
}

export async function answer(page: Page, answers: Answers) {
  await page.getByLabel('Birth month').selectOption({ label: answers.birthMonth })
  await page.getByLabel('Birth year').fill(answers.birthYear)
  await page.getByLabel('Retirement age').fill(answers.retirementAge)
  await page.getByLabel('Cash balance').fill(answers.cash)
  await page.getByLabel('Investment balance').fill(answers.investments)
  await page.getByLabel('Yearly income before tax').fill(answers.income)
  await page.getByLabel('Yearly spending').fill(answers.spending)
}

export const submit = (page: Page) => page.getByRole('button', { name: 'Show my projection' }).click()

/** Fills in the form with the answers above and waits for their result. */
export async function createPlan(page: Page) {
  await answer(page, ANSWERS)
  await submit(page)
  await expect(page.getByText(RESULT, { exact: true })).toBeVisible()
}
