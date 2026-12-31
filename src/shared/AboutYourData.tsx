import { useId } from 'react'
import { DATA_FACTS } from '@/shared/dataFacts'

/** `level` fits the heading under the headings around it. Without it, whatever surrounds the facts names them. */
export function AboutYourData({ level: Heading }: { level?: 'h2' | 'h3' | 'h4' }) {
  const id = useId()

  const facts = (
    <ul className="flex list-disc flex-col gap-1 pl-5">
      {DATA_FACTS.map((fact) => (
        <li key={fact}>{fact}</li>
      ))}
    </ul>
  )
  if (!Heading) return facts

  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <Heading id={id} className="font-semibold">
        Your data stays on this device
      </Heading>
      {facts}
    </section>
  )
}
