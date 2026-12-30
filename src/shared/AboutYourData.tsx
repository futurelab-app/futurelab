import { useId } from 'react'
import { DATA_FACTS } from '@/shared/dataFacts'

/** `level` fits the heading under the headings around it. */
export function AboutYourData({ level: Heading }: { level: 'h2' | 'h3' | 'h4' }) {
  const id = useId()

  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <Heading id={id} className="font-semibold">
        Your data stays on this device
      </Heading>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        {DATA_FACTS.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
    </section>
  )
}
