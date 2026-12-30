import {
  ageAtStart,
  DEFAULT_ASSUMPTIONS,
  defaultEndAge,
  FEE_LIMITS,
  GROWTH_LIMITS,
  MAX_END_AGE,
  RETURN_LIMITS,
  type PlanDoc,
} from '@/domain/plan'
import { formatRate } from '@/shared/format'
import { percentError, wholeAgeError } from '@/shared/inputs/errorText'
import { PercentInput } from '@/shared/inputs/PercentInput'
import { WholeNumberInput } from '@/shared/inputs/WholeNumberInput'
import { parsePercent, parseWholeNumber } from '@/shared/parse'
import { returnAboveInflation } from '../services/planEditor'
import { AutosaveField } from './AutosaveField'
import type { ValueSpec } from './useAutosave'

type Assumption = keyof PlanDoc['assumptions']
type Limits = { min: number; max: number }

function assume<K extends Assumption>(plan: PlanDoc, key: K, sourced: PlanDoc['assumptions'][K]): PlanDoc {
  return { ...plan, assumptions: { ...plan.assumptions, [key]: sourced } }
}

/** A typed percentage, refused in the field's words when it is not one or lies outside the limits. */
function typedRate(text: string, field: string, limits: Limits, apply: (plan: PlanDoc, rate: number) => PlanDoc) {
  const parsed = parsePercent(text, limits.min, limits.max)
  return parsed.ok
    ? { ok: true as const, apply: (plan: PlanDoc) => apply(plan, parsed.value) }
    : { ok: false as const, error: percentError(field, parsed.error, limits) }
}

function rate(
  key: 'investmentReturn' | 'inflation' | 'investmentFee',
  field: string,
  limits: Limits,
): ValueSpec<string> {
  return {
    text: (plan) => formatRate(plan.assumptions[key].value),
    stored: (plan) => String(plan.assumptions[key].value),
    check: (text) => typedRate(text, field, limits, (plan, value) => assume(plan, key, { value, source: 'entered' })),
    reset: (plan) => assume(plan, key, DEFAULT_ASSUMPTIONS[key]),
  }
}

/** A growth that follows inflation until it is given a rate of its own. */
function growth(key: 'salaryGrowth' | 'expenseGrowth', field: string): ValueSpec<string> {
  return {
    text: (plan) => {
      const { value } = plan.assumptions[key]
      return formatRate(value.follow === 'inflation' ? plan.assumptions.inflation.value : value.rate)
    },
    stored: (plan) => JSON.stringify(plan.assumptions[key].value),
    check: (text) =>
      typedRate(text, field, GROWTH_LIMITS, (plan, value) =>
        assume(plan, key, { value: { follow: 'none', rate: value }, source: 'entered' }),
      ),
    reset: (plan) => assume(plan, key, DEFAULT_ASSUMPTIONS[key]),
  }
}

const defaultRate = (key: 'investmentReturn' | 'inflation' | 'investmentFee') =>
  `The default is ${formatRate(DEFAULT_ASSUMPTIONS[key].value)}%.`

// Each reason is for the default, so a changed value says what the default was instead.
const FIELDS: { key: Assumption; label: string; spec: ValueSpec<string>; reason: string; changed: string }[] = [
  {
    key: 'investmentReturn',
    label: 'Investment return per year',
    spec: rate('investmentReturn', 'investment return', RETURN_LIMITS),
    reason: 'A judgment, not a forecast or a statistic.',
    changed: defaultRate('investmentReturn'),
  },
  {
    key: 'inflation',
    label: 'Inflation per year',
    spec: rate('inflation', 'inflation', GROWTH_LIMITS),
    reason: 'A judgment, not a forecast. Try other values to see how much it matters.',
    changed: defaultRate('inflation'),
  },
  {
    key: 'salaryGrowth',
    label: 'Salary growth per year',
    spec: growth('salaryGrowth', 'salary growth'),
    reason: 'Pay keeps pace with inflation, with no raises above it.',
    changed: 'The default follows inflation.',
  },
  {
    key: 'expenseGrowth',
    label: 'Expense growth per year',
    spec: growth('expenseGrowth', 'expense growth'),
    reason: 'Your spending buys the same things over time.',
    changed: 'The default follows inflation.',
  },
  {
    key: 'investmentFee',
    label: 'Investment fees per year',
    spec: rate('investmentFee', 'investment fees', FEE_LIMITS),
    reason: 'No fees assumed. Enter fund and advice fees if you pay them.',
    changed: defaultRate('investmentFee'),
  },
]

function setEndAge(plan: PlanDoc, endAge: PlanDoc['members'][number]['endAge']): PlanDoc {
  return { ...plan, members: [{ ...plan.members[0]!, endAge }] }
}

const planToAge: ValueSpec<string> = {
  text: (plan) => String(plan.members[0]!.endAge.value),
  stored: (plan) => String(plan.members[0]!.endAge.value),
  check: (text, plan) => {
    const above = ageAtStart(plan) + 1
    const parsed = parseWholeNumber(text, above, MAX_END_AGE)
    return parsed.ok
      ? { ok: true, apply: (stored) => setEndAge(stored, { value: parsed.value, source: 'entered' }) }
      : { ok: false, error: wholeAgeError('plan-to age', parsed.error, above, MAX_END_AGE) }
  },
  reset: (plan) => setEndAge(plan, { value: defaultEndAge(ageAtStart(plan)), source: 'default' }),
}

function PlanToAge({ plan }: { plan: PlanDoc }) {
  const byDefault = plan.members[0]!.endAge.source === 'default'

  return (
    <AutosaveField
      plan={plan}
      spec={planToAge}
      id="endAge"
      label="Plan to age"
      helper={
        byDefault
          ? 'A long horizon, so money is not assumed to run out early.'
          : `The default is ${defaultEndAge(ageAtStart(plan))}.`
      }
      badge={byDefault ? 'Default' : 'Your value'}
      canReset={!byDefault}
      quote={(saved) => `age ${saved}`}
    >
      {(control) => <WholeNumberInput {...control} />}
    </AutosaveField>
  )
}

function AboveInflation({ plan }: { plan: PlanDoc }) {
  const percent = (returnAboveInflation(plan) * 100).toFixed(1)
  const below = percent.startsWith('-') && Number(percent) !== 0

  return (
    <p className="text-sm">
      About {percent.replace('-', '')}% a year {below ? 'below' : 'above'} inflation.
    </p>
  )
}

export function Assumptions({ plan }: { plan: PlanDoc }) {
  return (
    <section aria-labelledby="assumptions" className="flex flex-col gap-4">
      <h2 id="assumptions">Assumptions</h2>
      {FIELDS.map(({ key, label, spec, reason, changed }) => {
        const byDefault = plan.assumptions[key].source === 'default'
        return (
          <div key={key} className="flex flex-col gap-4">
            <AutosaveField
              plan={plan}
              spec={spec}
              id={key}
              label={label}
              helper={byDefault ? reason : changed}
              badge={byDefault ? 'Default' : 'Your value'}
              canReset={!byDefault}
              quote={(saved) => `${saved}%`}
            >
              {(control) => <PercentInput {...control} signed={key !== 'investmentFee'} />}
            </AutosaveField>
            {key === 'inflation' && <AboveInflation plan={plan} />}
          </div>
        )
      })}
      <PlanToAge plan={plan} />
    </section>
  )
}
