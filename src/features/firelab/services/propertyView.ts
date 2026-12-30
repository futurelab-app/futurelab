import { PROPERTY_KINDS } from '@/domain/debtAndProperty'
import type { Property } from '@/domain/plan'
import { formatMoney, formatRate } from '@/shared/format'

function changeText(change: Property['change']): string {
  switch (change.kind) {
    case 'inflation':
      return 'Changes: follows inflation'
    case 'none':
      return 'Changes: stays the same'
    case 'custom':
      return `Changes: ${formatRate(change.rate)}% a year`
  }
}

export function propertyRow(property: Property) {
  return {
    value: formatMoney(property.valueCents),
    type: PROPERTY_KINDS.find(({ id }) => id === property.kind)!.label,
    change: changeText(property.change),
  }
}
