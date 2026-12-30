import { useMemo } from 'react'
import { diffWords, type Change } from 'diff'
import { t } from '@/lib/i18n'
import { Button } from '@/components/ui/button'

type LectureCompareProps = {
  original: string
  formatted: string
  onKeep: () => void
  onRestore: () => void
  restoring: boolean
}

const countWords = (changes: Change[]) =>
  changes.reduce((sum, c) => sum + (c.value.trim() ? c.value.trim().split(/\s+/).length : 0), 0)

/**
 * Before/after view of an AI formatting run: removed words are struck
 * through on the left, added words highlighted on the right, so the owner can
 * check that nothing was invented or lost.
 */
export function LectureCompare({ original, formatted, onKeep, onRestore, restoring }: LectureCompareProps) {
  const changes = useMemo(() => diffWords(original, formatted), [original, formatted])
  const added = countWords(changes.filter((c) => c.added))
  const removed = countWords(changes.filter((c) => c.removed))

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-5 py-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">{t.notes.review}</h2>
          <p className="mt-1 max-w-[65ch] text-muted-foreground">
            {added === 0 && removed === 0
              ? t.notes.noChanges
              : t.notes.changes(added, removed)}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" onClick={onRestore} disabled={restoring}>
            {restoring ? t.notes.restoring : t.notes.restore}
          </Button>
          <Button onClick={onKeep} disabled={restoring}>
            {t.notes.keep}
          </Button>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <DiffColumn label={t.notes.before} changes={changes} side="before" />
        <DiffColumn label={t.notes.after} changes={changes} side="after" />
      </div>
    </div>
  )
}

function DiffColumn({ label, changes, side }: { label: string; changes: Change[]; side: 'before' | 'after' }) {
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="text-[13px] font-normal tracking-normal text-muted-foreground">{label}</h3>
      <div className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
        {changes.map((change, i) => {
          if (side === 'before' && change.added) return null
          if (side === 'after' && change.removed) return null
          if (change.removed) {
            return (
              <del key={i} className="rounded-sm bg-destructive/15 text-destructive decoration-destructive/60">
                {change.value}
              </del>
            )
          }
          if (change.added) {
            return (
              <ins key={i} className="rounded-sm bg-success/15 no-underline">
                {change.value}
              </ins>
            )
          }
          return <span key={i}>{change.value}</span>
        })}
      </div>
    </section>
  )
}
