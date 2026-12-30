import { describe, expect, it } from 'vitest'
import { MAX_VERSIONS, newestVersions, VERSION_REASONS, type PlanVersion } from '@/domain/planVersion'
import { plan } from './plans'

const version = (savedAt: string, reason: PlanVersion['reason'] = 'restore'): PlanVersion => ({
  savedAt,
  reason,
  plan: plan(12),
})

describe('earlier versions of a plan', () => {
  it('lists the reasons a version is kept, and how many are kept', () => {
    expect(VERSION_REASONS).toEqual(['restore', 'restart', 'startOver', 'recovery'])
    expect(MAX_VERSIONS).toBe(10)
  })

  it('puts the newest first and keeps at most the number asked for', () => {
    const versions = [
      version('2027-01-02T00:00:00.000Z'),
      version('2027-03-01T00:00:00.000Z'),
      version('2027-02-01T00:00:00.000Z'),
    ]
    const before = [...versions]

    expect(newestVersions(versions, 2)).toEqual([versions[1], versions[2]])
    expect(newestVersions(versions, MAX_VERSIONS)).toHaveLength(3)
    expect(versions).toEqual(before)
  })

  it('keeps the order of versions saved at the same time', () => {
    const versions = VERSION_REASONS.map((reason) => version('2027-01-02T00:00:00.000Z', reason))

    expect(newestVersions(versions, MAX_VERSIONS).map((item) => item.reason)).toEqual(VERSION_REASONS)
  })
})
