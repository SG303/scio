import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { OptionCard, DocumentOptionLabel } from '@/components/OptionCard'
import { docTypeLabel } from '@/components/AddDocumentDialog'
import { groupDocuments } from '@/lib/documents'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { Document } from '@/types'

type DocumentPickerProps = {
  documents: Document[]
  selectedIds: number[]
  onToggle: (documentId: number) => void
  className?: string
}

/**
 * Multi-select of documents. Chapters split from a book are folded under
 * it, so a 40-chapter book stays one row until it is opened.
 */
export function DocumentPicker({ documents, selectedIds, onToggle, className }: DocumentPickerProps) {
  const groups = groupDocuments(documents)
  // books with a selected chapter start open, so the selection is visible
  const [openBooks, setOpenBooks] = useState<Set<number>>(
    () =>
      new Set(
        groups
          .filter((g) => g.chapters.some((c) => selectedIds.includes(c.id)))
          .map((g) => g.document.id)
      )
  )

  const toggleBook = (id: number) =>
    setOpenBooks((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div className={cn('grid gap-2', className)}>
      {groups.map(({ document, chapters }) => {
        const isOpen = openBooks.has(document.id)
        const selectedChapters = chapters.filter((c) => selectedIds.includes(c.id)).length
        return (
          <div key={document.id} className="space-y-2">
            <OptionCard
              indicator="checkbox"
              selected={selectedIds.includes(document.id)}
              onClick={() => onToggle(document.id)}
            >
              <DocumentOptionLabel
                title={document.title}
                docType={[docTypeLabel(document.doc_type), chapters.length > 0 && t.documents.wholeBook]
                  .filter(Boolean)
                  .join(', ')}
              />
            </OptionCard>

            {chapters.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => toggleBook(document.id)}
                  aria-expanded={isOpen}
                  className="ml-3 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[13px] text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', isOpen && 'rotate-90')} />
                  {t.documents.chapters(chapters.length)}
                  {selectedChapters > 0 && <span>, {t.documents.chaptersSelected(selectedChapters)}</span>}
                </button>
                {isOpen && (
                  <div className="ml-5 grid gap-2">
                    {chapters.map((chapter) => (
                      <OptionCard
                        key={chapter.id}
                        indicator="checkbox"
                        selected={selectedIds.includes(chapter.id)}
                        onClick={() => onToggle(chapter.id)}
                      >
                        <span className="block font-medium">{chapter.title}</span>
                        {chapter.page_start !== null && (
                          <span className="block text-[13px] text-muted-foreground">
                            {t.documents.pages(chapter.page_start, chapter.page_end ?? chapter.page_start)}
                          </span>
                        )}
                      </OptionCard>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}
