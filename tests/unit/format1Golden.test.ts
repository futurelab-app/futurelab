import { describe, expect, it } from 'vitest'
import { migratePlan } from '@/domain/planMigrations'
import { simulatePlan, type Projection } from '@/engines/projection/simulate'
import { FORMAT_1_GOLDEN, type GoldenYear } from './format1Golden'

function yearly({ months }: Projection): GoldenYear[] {
  const years: GoldenYear[] = []
  for (const m of months) {
    const year = Math.floor(m.month / 12)
    let row = years.at(-1)
    if (row?.[0] !== year) {
      row = [year, 0, 0, 0, 0, 0, []]
      years.push(row)
    }
    row[1] += m.incomeCents
    row[2] += m.spendingCents
    row[3] += m.shortfallCents
    row[4] += m.growthCents
    row[5] += m.feeCents
    row[6] = m.closingCents
  }
  return years
}

describe('plans saved in the first format', () => {
  it.each(FORMAT_1_GOLDEN)('gives the same results for $name', ({ record, years }) => {
    const migrated = migratePlan(structuredClone(record))
    if (migrated.status !== 'current') throw new Error(migrated.status)
    const outcome = simulatePlan(migrated.plan)
    if (!outcome.ok) throw new Error(outcome.reason)

    expect(yearly(outcome.projection)).toEqual(years)
  })
})
