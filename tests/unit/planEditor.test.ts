import { afterEach, describe, expect, it } from 'vitest'
import type { PlanDoc } from '@/domain/plan'
import { entered, starter } from './plans'
import { closeAndDeleteAll, connect, done, tab } from './tabs'

const starterPlan = () =>
  starter({ cashCents: 10_000_000, investmentCents: 50_000_000, yearlySpendingCents: 2_400_000 })

const assume = (change: Partial<PlanDoc['assumptions']>) => (plan: PlanDoc) => ({
  ...plan,
  assumptions: { ...plan.assumptions, ...change },
})
const returns = (rate: number) => assume({ investmentReturn: entered(rate) })
const inflates = (rate: number) => assume({ inflation: entered(rate) })
const charges = (rate: number) => assume({ investmentFee: entered(rate) })

/** A newly loaded tab, with the service that changes the plan. */
async function loadTab() {
  const app = await tab()
  const editor = await import('@/features/firelab/services/planEditor')
  return { ...app, ...editor }
}

/** The same, once it has opened the stored plan, as every tab that shows one has. */
async function openTab() {
  const app = await loadTab()
  await app.openStorage()
  return app
}

/** A tab showing a saved plan. */
async function withPlan() {
  const app = await loadTab()
  await app.createPlan(starterPlan())
  await app.openStorage()
  return app
}

afterEach(closeAndDeleteAll)

describe('changing the plan', () => {
  it('applies a change to the latest plan and saves it', async () => {
    const app = await withPlan()

    const result = await app.changePlan(returns(0.04))

    expect(result.ok).toBe(true)
    const stored = (await app.readPlan())!
    expect(stored.revision).toBe(2)
    expect(stored.assumptions.investmentReturn).toEqual(entered(0.04))
  })

  it('keeps what another tab saved before', async () => {
    const app = await withPlan()
    const other = await openTab()
    await other.changePlan(inflates(0.04))

    expect((await app.changePlan(returns(0.04))).ok).toBe(true)

    const { assumptions, revision } = (await app.readPlan())!
    expect([assumptions.investmentReturn.value, assumptions.inflation.value, revision]).toEqual([0.04, 0.04, 3])
  })

  it('saves nothing when the caller sees a clash, and hands over the latest plan', async () => {
    const app = await withPlan()

    const result = await app.changePlan(returns(0.04), (latest) => latest.revision === 1)

    expect(result).toEqual({ ok: false, reason: 'conflict', latest: await app.readPlan() })
    expect((await app.readPlan())!.revision).toBe(1)
  })

  it('reads again and saves when another tab saves in between', async () => {
    const app = await withPlan()
    const other = await openTab()
    let slipped: Promise<{ ok: boolean }> | undefined

    const result = await app.changePlan(returns(0.04), (latest) => {
      slipped ??= other.savePlan(inflates(0.04)(latest), latest.revision)
      return false
    })

    expect((await slipped!).ok).toBe(true)
    expect(result.ok).toBe(true)
    const { assumptions, revision } = (await app.readPlan())!
    expect([assumptions.investmentReturn.value, assumptions.inflation.value, revision]).toEqual([0.04, 0.04, 3])
  })

  it('gives up, with the other change kept, when another tab saves in between twice', async () => {
    const app = await withPlan()
    const other = await openTab()
    const slipped: Promise<{ ok: boolean }>[] = []

    const result = await app.changePlan(returns(0.04), (latest) => {
      slipped.push(other.savePlan(inflates(0.04)(latest), latest.revision))
      return false
    })

    await Promise.all(slipped)
    expect(slipped).toHaveLength(2)
    expect(result.ok).toBe(false)
    expect((await app.readPlan())!.assumptions.investmentReturn.value).toBe(0.06)
    expect((await app.readPlan())!.revision).toBe(3)
  })

  it('takes several changes made at once, one after another', async () => {
    const app = await withPlan()

    const results = await Promise.all([returns(0.04), inflates(0.03), charges(0.01)].map((r) => app.changePlan(r)))

    expect(results.map((result) => result.ok)).toEqual([true, true, true])
    const { assumptions, revision } = (await app.readPlan())!
    expect(revision).toBe(4)
    expect([assumptions.investmentReturn.value, assumptions.inflation.value, assumptions.investmentFee.value]).toEqual([
      0.04, 0.03, 0.01,
    ])
  })

  it('reports a plan that is no longer stored as a clash, and does not bring it back', async () => {
    const app = await openTab()

    expect(await app.changePlan(returns(0.04))).toEqual({ ok: false, reason: 'conflict', latest: null })
    expect(await app.readPlan()).toBeNull()
  })

  it('writes nothing over a plan from a newer version', async () => {
    const app = await withPlan()
    const database = await connect(indexedDB.open('futurelab'))
    const newer = { ...(await app.readPlan())!, schemaVersion: 2 }
    await done(database.transaction('plans', 'readwrite').objectStore('plans').put(newer))

    expect(await app.changePlan(returns(0.04))).toEqual({ ok: false, reason: 'readOnly' })
    expect((await app.readPlan())!.assumptions.investmentReturn.value).toBe(0.06)
  })

  it('writes nothing once another tab has upgraded the database', async () => {
    const app = await withPlan()
    await connect(indexedDB.open('futurelab', 20))

    expect(await app.changePlan(returns(0.04))).toEqual({ ok: false, reason: 'readOnly' })
  })

  it('reports a change that would break the plan as failed', async () => {
    const app = await withPlan()

    expect(await app.changePlan(returns(2))).toEqual({ ok: false, reason: 'failed' })
    expect((await app.readPlan())!.revision).toBe(1)
  })
})

describe('telling this tab from others', () => {
  it('does not count this tab’s own saves as another tab’s', async () => {
    const app = await withPlan()
    await app.changePlan(returns(0.04))
    await app.changePlan(returns(0.05))

    expect(app.changedElsewhereSince(1, (await app.readPlan())!)).toBe(false)
  })

  it('sees another tab’s save among its own', async () => {
    const app = await withPlan()
    const other = await openTab()
    await app.changePlan(returns(0.04))
    await other.changePlan(inflates(0.04))
    await app.changePlan(returns(0.05))
    const latest = (await app.readPlan())!

    expect(app.changedElsewhereSince(1, latest)).toBe(true)
    expect(app.changedElsewhereSince(3, latest)).toBe(false)
    expect(app.changedElsewhereSince(latest.revision, latest)).toBe(false)
  })
})

describe('the return above inflation', () => {
  it('is 3.4% a year at the defaults', async () => {
    const app = await openTab()

    expect((app.returnAboveInflation(starterPlan()) * 100).toFixed(1)).toBe('3.4')
    expect(app.returnAboveInflation(starterPlan())).toBeCloseTo(1.06 / 1.025 - 1, 12)
  })
})
