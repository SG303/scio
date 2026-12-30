import type { ReactNode } from 'react'

type SummaryListProps = {
  title?: string
  rows: (readonly [label: string, value: ReactNode] | false)[]
}

/** What was chosen, before it is created. */
export function SummaryList({ title, rows }: SummaryListProps) {
  return (
    <div>
      {title && <h3 className="mb-1.5 font-semibold">{title}</h3>}
      <dl>
        {rows
          .filter((row) => row !== false)
          .map(([label, value]) => (
            <div key={label} className="flex justify-between gap-6 py-1.5">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 truncate text-right font-medium">{value}</dd>
            </div>
          ))}
      </dl>
    </div>
  )
}
