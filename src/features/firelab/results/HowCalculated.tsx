import { ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/shared/ui/collapsible'

// Each line agrees with docs/FINANCIAL_ENGINE.md.
const RULES = [
  'The projection is calculated month by month.',
  'Paycheck savings come out before spending.',
  'Spending and loan payments come from cash first, then your other accounts in the order you added them, and never from a 529.',
  'Other savings and leftover cash use only what remains.',
  'Money left over first refills cash to the amount you set, then goes to your other savings in order, then to the place you chose.',
  'Property counts in net worth and is never spent.',
  "A loan's payments stop when it is paid off.",
]

const LEFT_OUT = [
  'Taxes, so real results will be worse',
  'Penalties for taking retirement money early',
  'Yearly contribution limits',
  'Employer matches with more than one step, employer money you get without saving, and yearly corrections of an uneven match',
  'Extra loan payments, changing interest rates and interest that builds up daily',
  'Social Security or pension calculation',
  'Market ups and downs (returns are the same every month)',
  'Linking a home to its mortgage, or selling property',
  'Stock compensation',
  'More than one person',
]

const list = (items: string[]) => (
  <ul className="flex list-disc flex-col gap-1 pl-6">
    {items.map((item) => (
      <li key={item}>{item}</li>
    ))}
  </ul>
)

export function HowCalculated({ endAge }: { endAge: number }) {
  return (
    <Collapsible className="flex max-w-[70ch] flex-col gap-4">
      <h2>
        <CollapsibleTrigger className="group flex items-center gap-1 rounded-md text-left">
          <ChevronRight aria-hidden="true" className="size-5 shrink-0 group-data-panel-open:rotate-90" />
          How this is calculated
        </CollapsibleTrigger>
      </h2>
      <CollapsibleContent className="flex flex-col gap-4">
        {list([...RULES, `“Until age ${endAge}” means up to the month you turn ${endAge}.`])}
        <h3 className="font-semibold">What this leaves out</h3>
        {list(LEFT_OUT)}
      </CollapsibleContent>
    </Collapsible>
  )
}
