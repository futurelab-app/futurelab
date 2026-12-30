import type { BrowserContext, Page } from '@playwright/test'
import { createStarterPlan, type PlanDoc } from '../../src/domain/plan'
import { CURRENT_DATABASE, otherTab, writePlan } from './database'

/**
 * A plan holding every kind of money: cash, a brokerage account, a 401(k), a home and a mortgage. Born January 1987,
 * earning until 60 and short of money later.
 */
export function fullFinances(): PlanDoc {
  let count = 0
  const plan = createStarterPlan(
    {
      birthMonth: '1987-01',
      retirementAge: 60,
      cashCents: 1_000_000,
      investmentCents: 3_000_000,
      yearlyIncomeCents: 9_000_000,
      yearlySpendingCents: 4_000_000,
    },
    '2027-01',
    () => `id-${++count}`,
  )
  const ownerId = plan.members[0]!.id
  const [cash, brokerage] = plan.accounts

  return {
    ...plan,
    accounts: [
      cash!,
      { ...brokerage!, type: 'brokerage', name: 'Brokerage' },
      { ...brokerage!, id: 'work', type: '401k', name: 'Work plan', openingCents: 5_000_000 },
    ],
    properties: [
      {
        id: 'home',
        ownerId,
        kind: 'home',
        name: 'Home',
        valueCents: 40_000_000,
        change: { kind: 'inflation' },
        balanceMonth: null,
      },
    ],
    loans: [
      {
        id: 'mortgage',
        ownerId,
        kind: 'mortgage',
        name: 'Mortgage',
        balanceCents: 30_000_000,
        annualRate: 0.065,
        paymentCents: 190_000,
        balanceMonth: null,
      },
    ],
  }
}

/** Opens the app on a plan already stored, as entered in an earlier visit. The clock is the caller's. */
export async function openStored(page: Page, context: BrowserContext, plan: object) {
  const other = await otherTab(context)
  await writePlan(other, plan, CURRENT_DATABASE)
  await other.close()
  await page.goto('./')
}
