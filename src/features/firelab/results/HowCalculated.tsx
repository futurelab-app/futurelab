import { ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/shared/ui/collapsible'

// Each line agrees with docs/FINANCIAL_ENGINE.md.
const RULES = [
  'The projection is calculated month by month.',
  'Money moves at the start of each month, then growth applies.',
  'Spending comes from cash first, then investments.',
]

const LEFT_OUT = [
  'Taxes',
  'Contributions and employer match',
  'Investing leftover cash',
  'Loans',
  'Social Security or pension calculation',
  'Market ups and downs (returns are the same every month)',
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
        {list([
          ...RULES,
          `“Until age ${endAge}” means up to the month you turn ${endAge}.`,
          'Unspent income stays in cash.',
        ])}
        <h3 className="font-semibold">What this leaves out</h3>
        {list(LEFT_OUT)}
      </CollapsibleContent>
    </Collapsible>
  )
}
