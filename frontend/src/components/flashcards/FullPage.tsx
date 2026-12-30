import type { ReactNode } from 'react'

/** Something other than a card, in place of the whole page. */
export function FullPage({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col items-start justify-center px-5 py-10">
        {children}
      </div>
    </div>
  )
}
