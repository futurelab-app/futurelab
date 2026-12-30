import { zodResolver } from '@hookform/resolvers/zod'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FormProvider, useController, useForm } from 'react-hook-form'
import { describe, expect, it, vi } from 'vitest'
import type { Frequency, Income } from '@/domain/plan'
import { incomeSchema, typedIncome, type IncomeTyped } from '@/features/firelab/plan/cashFlowForm'
import { DateRefEditor } from '@/features/firelab/plan/DateRefEditor'
import { from, income, starter } from './plans'

const HELPER = "Payments stop before the end month. 'Now' means January 2027, when the plan starts."

// Born January 1960 and retiring at 70, in a plan that starts in January 2027, when they are 67.
const base = starter({})
const me = base.members[0]!.id
const saved = { ...base, members: [{ ...base.members[0]!, retirementAge: 70 }] }

function FrequencyChoice() {
  const { field } = useController<IncomeTyped, 'frequency'>({ name: 'frequency' })
  return (
    <label>
      Frequency
      <select {...field}>
        <option value="monthly">Per month</option>
        <option value="once">One time</option>
      </select>
    </label>
  )
}

type HarnessProps = { item: Income | null; onSave(values: unknown): void | Promise<void> }

function Harness({ item, onSave }: HarnessProps) {
  const form = useForm({
    resolver: zodResolver(incomeSchema(saved, item)),
    defaultValues: { ...typedIncome(saved, item), name: 'Pension', amount: '1,000' },
  })
  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={form.handleSubmit((values) => onSave(values))}>
        <FrequencyChoice />
        <DateRefEditor plan={saved} />
        <button type="submit">Save</button>
      </form>
    </FormProvider>
  )
}

function open(item: Income | null = null, onSave: HarnessProps['onSave'] = () => {}) {
  const save = vi.fn(onSave)
  render(<Harness item={item} onSave={save} />)
  return { save, user: userEvent.setup() }
}

type User = ReturnType<typeof userEvent.setup>

const phrase = (name: string) => screen.getByRole('button', { name })
const expand = (user: User, name = 'Now until retirement') => user.click(phrase(name))
const group = (name: string) => screen.getByRole('group', { name })
const choose = (user: User, legend: string, choice: string) =>
  user.click(within(group(legend)).getByRole('radio', { name: choice }))
const choices = (legend: string) =>
  within(group(legend))
    .getAllByRole('radio')
    .map((radio) => radio.closest('label')!.textContent)
const field = <Element extends HTMLElement = HTMLInputElement>(legend: string, label: string) =>
  within(group(legend)).getByLabelText<Element>(label)
const pickMonth = async (user: User, legend: string, month: string, year: string) => {
  await user.selectOptions(field(legend, 'Month'), month)
  await user.clear(field(legend, 'Year'))
  await user.type(field(legend, 'Year'), year)
}
const submit = (user: User) => user.click(screen.getByRole('button', { name: 'Save' }))
const frequency = (user: User, value: Frequency) => user.selectOptions(screen.getByLabelText('Frequency'), value)

describe('the start and end editor', () => {
  it('shows the phrase, closed, and opens to the choices of a start and an end', async () => {
    const { user } = open()

    expect(phrase('Now until retirement')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('radio')).toBeNull()

    await expand(user)

    expect(phrase('Now until retirement')).toHaveAttribute('aria-expanded', 'true')
    expect(choices('Start')).toEqual(['Now', 'On a date', 'At an age', 'At retirement'])
    expect(choices('End')).toEqual(['At retirement', 'On a date', 'At an age', 'End of plan'])
    expect(screen.getByText(HELPER)).toBeVisible()
  })

  it('starts "On a date" and "At an age" blank, and refuses them left blank', async () => {
    const { save, user } = open()
    await expand(user)
    await choose(user, 'Start', 'On a date')
    await choose(user, 'End', 'At an age')

    expect(field('Start', 'Month')).toHaveValue('')
    expect(field('Start', 'Year')).toHaveValue('')
    expect(field('End', 'Age')).toHaveValue('')

    await user.click(phrase('From a date you choose until an age you choose'))
    await submit(user)

    expect(await screen.findByText('Enter month.')).toBeVisible()
    expect(screen.getByText('Enter year.')).toBeVisible()
    expect(screen.getByText('Enter age.')).toBeVisible()
    await vi.waitFor(() => expect(field('Start', 'Month')).toHaveFocus())
    expect(field('Start', 'Month')).toHaveAttribute('aria-invalid', 'true')
    expect(save).not.toHaveBeenCalled()
  })

  it('brings back what was typed when a choice is chosen again', async () => {
    const { user } = open()
    await expand(user)
    await choose(user, 'End', 'At an age')
    await user.type(field('End', 'Age'), '75')
    await choose(user, 'End', 'On a date')
    await pickMonth(user, 'End', '3', '2030')

    await choose(user, 'End', 'At an age')
    expect(field('End', 'Age')).toHaveValue('75')
    await choose(user, 'End', 'On a date')
    expect(field<HTMLSelectElement>('End', 'Month')).toHaveValue('3')
    expect(field('End', 'Year')).toHaveValue('2030')
    expect(phrase('Now until March 2030')).toBeVisible()
  })

  it('asks one "When" of a one-time amount, and keeps the dates of a repeating one', async () => {
    const { save, user } = open()
    await expand(user)
    await choose(user, 'End', 'At an age')
    await user.type(field('End', 'Age'), '75')

    await frequency(user, 'once')
    expect(screen.queryByRole('group', { name: 'Start' })).toBeNull()
    expect(choices('When')).toEqual(['On a date', 'At an age', 'At retirement'])
    expect(phrase('Once, choose when')).toBeVisible()
    await pickMonth(user, 'When', '6', '2030')
    expect(phrase('Once, in June 2030')).toBeVisible()

    await frequency(user, 'monthly')
    expect(phrase('Now until age 75')).toBeVisible()

    await frequency(user, 'once')
    await submit(user)
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ start: from('2030-06'), end: { at: 'age', age: 75, memberId: me } }),
    )
  })

  it('keeps the stored end of a one-time amount, which it does not show', async () => {
    const item = income({ frequency: 'once', start: from('2030-06'), end: { at: 'age', age: 80, memberId: me } })
    const { save, user } = open(item)

    await submit(user)

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ start: from('2030-06'), end: item.end }))
  })

  it('offers a stored choice it would not otherwise offer, so that saving does not change it', async () => {
    const item = income({ frequency: 'once', start: { at: 'planStart' } })
    const { save, user } = open(item)
    await expand(user, 'Once, now')

    expect(choices('When')).toEqual(['On a date', 'At an age', 'At retirement', 'Now'])
    await submit(user)

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ start: item.start, end: item.end }))
  })

  it.each([
    ['End must be after start.', '6', '2030', '5', '2030'],
    ['Choose January 2027 or later.', '12', '2026', '5', '2030'],
  ])('opens itself on "%s"', async (message, startMonth, startYear, endMonth, endYear) => {
    const { save, user } = open()
    await expand(user)
    await choose(user, 'Start', 'On a date')
    await pickMonth(user, 'Start', startMonth, startYear)
    await choose(user, 'End', 'On a date')
    await pickMonth(user, 'End', endMonth, endYear)
    await user.click(screen.getByRole('button', { name: /^From / }))
    expect(screen.queryByRole('radio')).toBeNull()

    await submit(user)

    expect(await screen.findByText(message)).toBeVisible()
    expect(screen.getByRole('button', { name: /^From / })).toHaveAttribute('aria-expanded', 'true')
    expect(save).not.toHaveBeenCalled()
  })

  it('says which ages are left, and clears the error once the age will do', async () => {
    const { save, user } = open()
    await expand(user)
    await choose(user, 'End', 'At an age')
    await user.type(field('End', 'Age'), '30')

    await submit(user)

    const error = await screen.findByText('Choose an age of 67 or older.')
    expect(error).toBeVisible()
    expect(error.querySelector('svg')).not.toBeNull()
    await vi.waitFor(() => expect(field('End', 'Age')).toHaveFocus())
    expect(field('End', 'Age')).toHaveAccessibleDescription('Choose an age of 67 or older.')

    await user.clear(field('End', 'Age'))
    await user.type(field('End', 'Age'), '75')
    await vi.waitFor(() => expect(screen.queryByText('Choose an age of 67 or older.')).toBeNull())
    await submit(user)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ end: { at: 'age', age: 75, memberId: me } }))
  })

  it('focuses the chosen radio button when the wrong choice has no field', async () => {
    const { save, user } = open()
    await expand(user)
    await choose(user, 'Start', 'At an age')
    await user.type(field('Start', 'Age'), '72')

    await submit(user)

    expect(await screen.findByText('End must be after start.')).toBeVisible()
    const chosen = within(group('End')).getByRole('radio', { name: 'At retirement' })
    await vi.waitFor(() => expect(field('Start', 'Age')).not.toHaveFocus())
    await vi.waitFor(() => expect(chosen).toHaveFocus())
    expect(save).not.toHaveBeenCalled()
  })

  it('works by keyboard alone', async () => {
    const { save, user } = open()

    await user.tab()
    await user.tab()
    expect(phrase('Now until retirement')).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.tab()
    expect(within(group('Start')).getByRole('radio', { name: 'Now' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(within(group('Start')).getByRole('radio', { name: 'On a date' })).toBeChecked()
    await user.tab()
    expect(field('Start', 'Month')).toHaveFocus()
    await user.selectOptions(field('Start', 'Month'), '3')
    await user.tab()
    await user.keyboard('2030')
    await user.tab()
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}')
    expect(within(group('End')).getByRole('radio', { name: 'End of plan' })).toBeChecked()

    await submit(user)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ start: from('2030-03'), end: { at: 'planEnd' } }))
  })

  it('saves a stored start that has passed, and refuses another one', async () => {
    const item = income({ start: from('2025-01'), end: { at: 'planEnd' } })
    const { save, user } = open(item)
    await submit(user)

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ start: from('2025-01'), end: item.end }))

    save.mockClear()
    await expand(user, 'From January 2025 until the end of the plan')
    await pickMonth(user, 'Start', '2', '2025')
    await submit(user)

    expect(await screen.findByText('Choose January 2027 or later.')).toBeVisible()
    expect(save).not.toHaveBeenCalled()
  })

  it.each([
    ['a one-time amount in the past', income({ frequency: 'once', start: from('2025-01') })],
    [
      'ages that have passed',
      income({ start: { at: 'age', age: 60, memberId: me }, end: { at: 'age', age: 65, memberId: me } }),
    ],
    ['a year before any that could be typed', income({ start: from('1850-01'), end: { at: 'planEnd' } })],
  ])('saves %s as it was stored', async (_, item) => {
    const { save, user } = open(item)

    await submit(user)

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ start: item.start, end: item.end }))
  })

  it('cannot be changed while the form saves', async () => {
    const { user } = open(null, () => new Promise<void>(() => {}))
    await expand(user)

    await submit(user)

    await vi.waitFor(() => expect(phrase('Now until retirement')).toHaveAttribute('aria-disabled', 'true'))
    for (const radio of screen.getAllByRole('radio')) expect(radio).toHaveAttribute('aria-disabled', 'true')
  })
})
