import { useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { ageAt, monthIndex, toMonthIndex, toMonthKey } from '@/domain/months'
import {
  ageAtStart,
  birthYearLimits,
  defaultEndAge,
  isStartingAge,
  MAX_RETIREMENT_AGE,
  MIN_RETIREMENT_AGE,
  type PlanDoc,
} from '@/domain/plan'
import { hasDraftHere, useHasDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { formatMonth } from '@/shared/format'
import { birthYearError, wholeAgeError } from '@/shared/inputs/errorText'
import { FormField } from '@/shared/inputs/FormField'
import { MonthOptions } from '@/shared/inputs/MonthOptions'
import { WholeNumberInput } from '@/shared/inputs/WholeNumberInput'
import { parseWholeNumber } from '@/shared/parse'
import { Button } from '@/shared/ui/button'
import { NativeSelect } from '@/shared/ui/native-select'
import { useReadOnly } from '../services/planEditor'
import { currentMonth } from '../services/planning'
import { HELD } from '../services/replacement'
import { restartBlock } from '../services/restarting'
import { AutosaveField } from './AutosaveField'
import { AutosaveError, AutosaveStatus, SavedMark } from './AutosaveStatus'
import { UpdateBalancesDialog } from './UpdateBalancesDialog'
import { useAutosave, type ValueSpec } from './useAutosave'

type Member = PlanDoc['members'][number]
type Birth = { month: string; year: string }
type BirthErrors = { month?: string; year?: string }

function changeMember(plan: PlanDoc, change: Partial<Member>): PlanDoc {
  return { ...plan, members: [{ ...plan.members[0]!, ...change }] }
}

/** Month and year are one answer, so they are checked and saved together. */
const birthDate: ValueSpec<Birth, BirthErrors> = {
  text: (plan) => {
    const born = toMonthIndex(plan.members[0]!.birthMonth)
    return { month: String((born % 12) + 1), year: String(Math.floor(born / 12)) }
  },
  stored: (plan) => plan.members[0]!.birthMonth,
  check: (typed, plan) => {
    const start = toMonthIndex(plan.startMonth)
    const { min, max } = birthYearLimits(start)
    const year = parseWholeNumber(typed.year, min, max)
    const refuse = (error: BirthErrors) => ({ ok: false as const, error })

    if (!typed.month || !year.ok) {
      return refuse({
        month: typed.month ? undefined : 'Enter birth month.',
        year: year.ok ? undefined : year.error === 'empty' ? 'Enter birth year.' : birthYearError(start),
      })
    }
    const born = monthIndex(year.value, Number(typed.month))
    const age = ageAt(born, start)
    if (!isStartingAge(age)) return refuse({ year: birthYearError(start) })
    const { endAge } = plan.members[0]!
    if (endAge.source === 'entered' && age >= endAge.value) {
      return refuse({
        year: `With this birth date you are ${age}, and the plan ends at age ${endAge.value}. Raise Plan to age first.`,
      })
    }
    return {
      ok: true,
      apply: (stored) => {
        const saved = stored.members[0]!.endAge
        // The default depends on the age, so it moves with the birth date.
        const endAge = saved.source === 'default' ? { ...saved, value: defaultEndAge(age) } : saved
        return changeMember(stored, { birthMonth: toMonthKey(born), endAge })
      },
    }
  },
}

const retirementAge: ValueSpec<string> = {
  text: (plan) => String(plan.members[0]!.retirementAge),
  stored: (plan) => String(plan.members[0]!.retirementAge),
  check: (text) => {
    const parsed = parseWholeNumber(text, MIN_RETIREMENT_AGE, MAX_RETIREMENT_AGE)
    return parsed.ok
      ? { ok: true, apply: (plan) => changeMember(plan, { retirementAge: parsed.value }) }
      : {
          ok: false,
          error: wholeAgeError('retirement age', parsed.error, MIN_RETIREMENT_AGE, MAX_RETIREMENT_AGE),
        }
  },
}

const PAIR = ['birthMonth', 'birthYear']

function BirthDate({ plan }: { plan: PlanDoc }) {
  const autosave = useAutosave(plan, birthDate, (error) => (error?.month ? 'birthMonth' : 'birthYear'))
  const { value, savedText, error, conflict, failed, unsaved, readOnly } = autosave
  const quote = formatMonth(monthIndex(Number(savedText.year), Number(savedText.month)))
  const describedBy = conflict || failed || unsaved ? 'birthYear-status' : undefined
  const problem = (message?: string) => message && <AutosaveError message={message} quote={quote} />
  const events = {
    onFocus: autosave.focus,
    // Moving between the two is not leaving the answer.
    onBlur: (event: FocusEvent) => {
      if (!PAIR.includes(event.relatedTarget?.id ?? '')) autosave.blur()
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) autosave.flush()
    },
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(10rem,100%),1fr))] items-start gap-4">
        <FormField
          id="birthMonth"
          label="Birth month"
          describedBy={describedBy}
          error={problem(error?.month)}
          status={null}
        >
          {(ids) => (
            <NativeSelect
              className="w-full"
              {...ids}
              {...events}
              value={value.month}
              disabled={readOnly}
              onChange={(event) => autosave.type({ ...value, month: event.target.value })}
            >
              <MonthOptions />
            </NativeSelect>
          )}
        </FormField>
        <FormField
          id="birthYear"
          label="Birth year"
          describedBy={describedBy}
          error={problem(error?.year)}
          aside={<SavedMark saved={autosave.saved} />}
          status={null}
        >
          {(ids) => (
            <WholeNumberInput
              {...ids}
              {...events}
              value={value.year}
              readOnly={readOnly}
              onChange={(year) => autosave.type({ ...value, year })}
            />
          )}
        </FormField>
      </div>
      <div aria-live="polite">
        <AutosaveStatus autosave={autosave} id="birthYear" quote={quote} />
      </div>
    </div>
  )
}

function UpdateBalances({ plan }: { plan: PlanDoc }) {
  const readOnly = useReadOnly()
  const hasDraft = useHasDraft()
  // Counts the openings, so that each starts empty.
  const [opening, setOpening] = useState(0)
  const [open, setOpen] = useState(false)
  const [held, setHeld] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const block = restartBlock(plan, currentMonth())

  function press() {
    // An open form holds the plan as it was, which a restart would write over.
    setHeld(hasDraftHere())
    if (hasDraftHere()) return
    setOpening((count) => count + 1)
    setOpen(true)
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        ref={button}
        variant="outline"
        onClick={press}
        disabled={readOnly || !!block}
        // The reason is read out with the button, so it has to stay reachable. It is also what a point on it hits.
        focusableWhenDisabled={!!block}
        className="data-disabled:pointer-events-auto"
        aria-describedby={block ? 'update-balances-block' : undefined}
      >
        Update balances
      </Button>
      {block && (
        <p id="update-balances-block" className="text-sm text-muted-foreground">
          {block}
        </p>
      )}
      {held && hasDraft && <ErrorNotice>{HELD.here}</ErrorNotice>}
      {opening > 0 && (
        <UpdateBalancesDialog
          key={opening}
          plan={plan}
          open={open}
          onClose={() => setOpen(false)}
          returnFocus={() => button.current}
        />
      )}
    </div>
  )
}

export function AboutYou({ plan }: { plan: PlanDoc }) {
  const retiredAtStart = plan.members[0]!.retirementAge <= ageAtStart(plan)

  return (
    <section aria-labelledby="about-you" className="flex flex-col gap-4">
      <h2 id="about-you">About you</h2>
      <BirthDate plan={plan} />
      <AutosaveField
        plan={plan}
        spec={retirementAge}
        id="retirementAge"
        label="Retirement age"
        note={
          retiredAtStart ? 'You are at or past this age, so income that ends at retirement is not counted.' : undefined
        }
        quote={(saved) => `age ${saved}`}
      >
        {(control) => <WholeNumberInput {...control} />}
      </AutosaveField>
      <p className="text-sm text-muted-foreground">
        Plan starts {formatMonth(toMonthIndex(plan.startMonth))}. Balances are as of the start of that month.
      </p>
      <UpdateBalances plan={plan} />
    </section>
  )
}
