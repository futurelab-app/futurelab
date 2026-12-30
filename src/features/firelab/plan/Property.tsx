import type { PlanDoc, Property as Owned } from '@/domain/plan'
import { propertyRow } from '../services/propertyView'
import { ItemList } from './ItemList'
import { PropertyForm } from './PropertyForm'

function Row({ property }: { property: Owned }) {
  const { value, type, change } = propertyRow(property)

  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="font-medium wrap-anywhere">{property.name}</p>
      <p className="flex flex-wrap gap-x-2">
        <span className="whitespace-nowrap tabular-nums">{value}</span>
        <span className="text-muted-foreground">{type}</span>
      </p>
      <p className="text-muted-foreground">{change}</p>
    </div>
  )
}

export function Property({ plan }: { plan: PlanDoc }) {
  return (
    <section aria-labelledby="property" className="flex flex-col gap-4">
      <h2 id="property">Property</h2>
      <ItemList
        kind="property"
        items={plan.properties}
        empty={
          plan.properties.length
            ? null
            : {
                heading: 'No property',
                body: 'Add a home, a car or anything else you would count. It is never spent to cover expenses.',
              }
        }
        row={(property) => <Row property={property} />}
        form={(property, close) => <PropertyForm plan={plan} property={property} onClose={close} />}
      />
    </section>
  )
}
