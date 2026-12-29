import { NativeSelectOption } from '@/shared/ui/native-select'

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** The choices of a month select, whose values count from 1. The blank one means no month. */
export function MonthOptions() {
  return (
    <>
      <NativeSelectOption value="">Month</NativeSelectOption>
      {MONTHS.map((month, index) => (
        <NativeSelectOption key={month} value={index + 1}>
          {month}
        </NativeSelectOption>
      ))}
    </>
  )
}
