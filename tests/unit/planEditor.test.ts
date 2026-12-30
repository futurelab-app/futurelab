import 'fake-indexeddb/auto'
import { liveQuery } from 'dexie'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PlanDoc } from '@/domain/plan'
import { rawPut, tables } from './database'
import { NEWER_DATABASE, NEWER_FORMAT } from './newer'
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
    const newer = { ...(await app.readPlan())!, schemaVersion: NEWER_FORMAT }
    await done(database.transaction('plans', 'readwrite').objectStore('plans').put(newer))

    expect(await app.changePlan(returns(0.04))).toEqual({ ok: false, reason: 'readOnly' })
    expect((await app.readPlan())!.assumptions.investmentReturn.value).toBe(0.06)
  })

  it('writes nothing once another tab has upgraded the database', async () => {
    const app = await withPlan()
    await connect(indexedDB.open('futurelab', NEWER_DATABASE))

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

type Tab = Awaited<ReturnType<typeof openTab>>

/** Another plan than the saved one, told apart by its inflation rate. */
const replacement = (change: Partial<PlanDoc> = {}) => ({ ...inflates(0.05)(starterPlan()), ...change })

/** Replaces the plan that the tab sees now. */
async function replaceFrom(app: Tab, incoming = replacement()) {
  const { id, revision } = (await app.readPlan())!
  return app.replaceCurrentPlan(incoming, { reason: 'restore', expected: { id, revision } })
}

const versionPlans = async () => (await tables()).versions.map((version) => (version as { plan: PlanDoc }).plan)

describe('replacing the plan', () => {
  it.each([
    ['the new plan has the same id', {}],
    ['the new plan has another id', { id: 'other' }],
    ['the new plan came with a lower revision', { revision: 1 }],
  ])('a form opened earlier in another tab gets a conflict when %s', async (_name, change) => {
    const app = await withPlan()
    await app.changePlan(returns(0.03))
    await app.changePlan(returns(0.04))
    const other = await openTab()
    // A form remembers the revision it was opened from.
    const seen = (await other.readPlan())!.revision

    expect((await replaceFrom(app, replacement(change))).ok).toBe(true)

    const result = await other.changePlan(returns(0.09), (latest) => other.changedElsewhereSince(seen, latest))
    expect(result).toEqual({ ok: false, reason: 'conflict', latest: await app.readPlan() })
    expect((await app.readPlan())!.assumptions.investmentReturn.value).toBe(0.06)
    expect((await app.readPlan())!.revision).toBe(4)
  })

  it('is not taken for another tab’s save', async () => {
    const app = await withPlan()

    await replaceFrom(app, replacement({ id: 'other' }))

    expect(app.changedElsewhereSince(1, (await app.readPlan())!)).toBe(false)
  })

  it('does not count another tab’s save as its own once revisions have started over', async () => {
    const app = await withPlan()
    await app.changePlan(returns(0.04))
    const database = await connect(indexedDB.open('futurelab'))
    await done(database.transaction('plans', 'readwrite').objectStore('plans').clear())

    await app.replaceCurrentPlan(starterPlan(), { reason: 'restore', expected: null })
    const other = await openTab()
    await other.changePlan(inflates(0.04))

    const latest = (await app.readPlan())!
    expect(latest.revision).toBe(2)
    expect(app.changedElsewhereSince(1, latest)).toBe(true)
  })

  it('keeps a change queued before it, and applies one queued after it to the new plan', async () => {
    const app = await withPlan()

    const [before, replaced, after] = await Promise.all([
      app.changePlan(returns(0.04)),
      app.replaceCurrentPlan(replacement(), { reason: 'restart', expected: { id: starterPlan().id, revision: 2 } }),
      app.changePlan(charges(0.01)),
    ])

    expect([before.ok, replaced.ok, after.ok]).toEqual([true, true, true])
    expect((await versionPlans()).map((plan) => plan.assumptions.investmentReturn.value)).toEqual([0.04])
    const { assumptions, revision } = (await app.readPlan())!
    expect(revision).toBe(4)
    expect([assumptions.investmentReturn.value, assumptions.inflation.value, assumptions.investmentFee.value]).toEqual([
      0.06, 0.05, 0.01,
    ])
  })

  it.each([
    ['two calls of one tab', (app: Tab) => Promise.resolve(app)],
    ['two tabs', () => openTab()],
  ])('replaces once when %s ask for the same plan', async (_name, second) => {
    const app = await withPlan()
    const other = await second(app)
    const options = { reason: 'restore', expected: { id: starterPlan().id, revision: 1 } } as const

    const results = await Promise.all([
      app.replaceCurrentPlan(replacement(), options),
      other.replaceCurrentPlan(replacement({ id: 'other' }), options),
    ])

    expect(results.map((result) => result.ok).sort()).toEqual([false, true])
    expect(results.find((result) => !result.ok)).toEqual({
      ok: false,
      reason: 'conflict',
      latest: await app.readPlan(),
    })
    expect(await versionPlans()).toHaveLength(1)
    expect((await app.readPlan())!.revision).toBe(2)
  })

  it('counts up with each replacement made in this tab, and only then', async () => {
    const app = await withPlan()
    const other = await openTab()

    await app.changePlan(returns(0.04))
    expect((await app.replaceCurrentPlan(replacement(), { reason: 'restore', expected: null })).ok).toBe(false)
    expect(app.planGeneration()).toBe(0)

    await replaceFrom(app)
    await replaceFrom(app)

    expect(app.planGeneration()).toBe(2)
    expect(other.planGeneration()).toBe(0)
  })

  it('writes nothing once another tab has upgraded the database', async () => {
    const app = await withPlan()
    const before = await tables()
    await connect(indexedDB.open('futurelab', NEWER_DATABASE))

    const result = await app.replaceCurrentPlan(replacement(), {
      reason: 'restore',
      expected: { id: starterPlan().id, revision: 1 },
    })

    expect(result).toEqual({ ok: false, reason: 'readOnly' })
    expect(app.planGeneration()).toBe(0)
    expect(await tables()).toEqual(before)
  })

  it('writes nothing over a plan from a newer version', async () => {
    const app = await withPlan()
    await rawPut({ ...(await app.readPlan())!, schemaVersion: NEWER_FORMAT })
    const before = await tables()

    expect(await replaceFrom(app)).toEqual({ ok: false, reason: 'readOnly' })
    expect(await tables()).toEqual(before)
  })

  it('never shows a screen an empty app or a deletion made elsewhere', async () => {
    const app = await withPlan()
    const other = await openTab()
    const seen: (PlanDoc | null | undefined)[][] = [[], []]
    const watching = [app, other].map((each, index) =>
      liveQuery(() => each.readPlanForScreen()).subscribe((plan) => seen[index]!.push(plan)),
    )
    await vi.waitFor(() => expect(seen.map((plans) => plans.length)).toEqual([1, 1]))

    await replaceFrom(app, replacement({ id: 'other' }))
    await vi.waitFor(() => expect(seen.map((plans) => plans.at(-1)?.id)).toEqual(['other', 'other']))
    watching.forEach((subscription) => subscription.unsubscribe())

    expect(seen.flat().every((plan) => !!plan)).toBe(true)
    expect([app, other].map((each) => each.getStorageState().status)).toEqual(['ready', 'ready'])
  })
})

describe('the return above inflation', () => {
  it('is 3.4% a year at the defaults', async () => {
    const app = await openTab()

    expect((app.returnAboveInflation(starterPlan()) * 100).toFixed(1)).toBe('3.4')
    expect(app.returnAboveInflation(starterPlan())).toBeCloseTo(1.06 / 1.025 - 1, 12)
  })
})
