export type MonthKey = string

export function toMonthIndex(key: MonthKey): number {
  const [year, month] = key.split('-')
  return Number(year) * 12 + Number(month) - 1
}

export function toMonthKey(index: number): MonthKey {
  const year = String(Math.floor(index / 12)).padStart(4, '0')
  return `${year}-${String((index % 12) + 1).padStart(2, '0')}`
}

export function ageAt(birthMonth: number, month: number): number {
  return Math.floor((month - birthMonth) / 12)
}
