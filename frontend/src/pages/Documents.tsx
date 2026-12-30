import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText, Plus, Scissors, Trash2 } from 'lucide-react'
import { AddDocumentDialog, DOC_TYPES } from '@/components/AddDocumentDialog'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { SplitChaptersDialog } from '@/components/documents/SplitChaptersDialog'
import { EmptyState } from '@/components/EmptyState'
import { List, ListRow, RowActions, RowText, textButtonClass } from '@/components/List'
import { PageHeader, SectionHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { toast } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { queryKeys } from '@/lib/constants'
import { groupDocuments } from '@/lib/documents'
import { t } from '@/lib/i18n'
import { cn, formatDay } from '@/lib/utils'
import { documentsApi } from '@/services/api'
import type { Document } from '@/types'

export default function Documents() {
  const queryClient = useQueryClient()
  const [isAddOpen, setIsAddOpen] = useState(false)
  const [deleting, setDeleting] = useState<Document | null>(null)
  const [splitting, setSplitting] = useState<Document | null>(null)
  const [openBooks, setOpenBooks] = useState<number[]>([])

  const toggleBook = (id: number) =>
    setOpenBooks((open) => (open.includes(id) ? open.filter((other) => other !== id) : [...open, id]))

  const { data: documents = [], isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.documents,
    queryFn: documentsApi.list,
  })

  const deleteMutation = useMutation({
    mutationFn: documentsApi.delete,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.documents })
      setDeleting(null)
      toast.success(t.documents.deleted)
    },
    onError: (err) => toast.error(err.message || t.documents.deleteFailed),
  })

  if (isLoading || error) return <QueryState loading={isLoading} error={error} onRetry={refetch} />

  const titles = {
    exam_objectives: t.documents.objectives,
    study_guide: t.documents.guide,
    example_questions: t.documents.examples,
  }
  const deleteItem = (document: Document) => (
    <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleting(document)}>
      <Trash2 className="mr-2 h-4 w-4" />
      {t.delete}
    </DropdownMenuItem>
  )

  return (
    <div>
      <PageHeader
        title={t.documents.title}
        description={documents.length > 0 && t.documents.intro}
        actions={
          documents.length > 0 && (
            <Button variant="outline" onClick={() => setIsAddOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />
              {t.documents.add}
            </Button>
          )
        }
      />

      {documents.length === 0 && (
        <EmptyState
          icon={FileText}
          title={t.documents.empty}
          description={t.documents.emptyText}
          className="mt-6"
          action={<Button onClick={() => setIsAddOpen(true)}>{t.documents.add}</Button>}
        />
      )}

      {DOC_TYPES.map((type) => {
        const groups = groupDocuments(documents.filter((doc) => doc.doc_type === type))
        if (groups.length === 0) return null
        return (
          <section key={type} className="mt-7">
            <SectionHeader title={titles[type]} />
            <List>
              {groups.map(({ document, chapters }) => {
                const isOpen = openBooks.includes(document.id)
                return (
                  <div key={document.id}>
                    <ListRow>
                      <RowText
                        title={document.title}
                        details={
                          <>
                            {[document.file_name, formatDay(document.created_at)].filter(Boolean).join(', ')}
                            {document.content && (
                              <span className="line-clamp-1">{document.content.slice(0, 150)}</span>
                            )}
                          </>
                        }
                      />
                      {chapters.length > 0 && (
                        <button
                          type="button"
                          className={cn(textButtonClass, 'shrink-0')}
                          onClick={() => toggleBook(document.id)}
                          aria-expanded={isOpen}
                        >
                          {t.documents.chapters(chapters.length)}
                        </button>
                      )}
                      <RowActions label={t.moreFor(document.title)}>
                        {chapters.length === 0 && (
                          <>
                            <DropdownMenuItem onClick={() => setSplitting(document)}>
                              <Scissors className="mr-2 h-4 w-4" />
                              {t.documents.split}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                          </>
                        )}
                        {deleteItem(document)}
                      </RowActions>
                    </ListRow>
                    {isOpen &&
                      chapters.map((chapter) => (
                        <ListRow key={chapter.id} className="pl-6">
                          <RowText
                            title={chapter.title}
                            details={
                              chapter.page_start !== null &&
                              t.documents.pages(chapter.page_start, chapter.page_end ?? chapter.page_start)
                            }
                          />
                          <RowActions label={t.moreFor(chapter.title)}>{deleteItem(chapter)}</RowActions>
                        </ListRow>
                      ))}
                  </div>
                )
              })}
            </List>
          </section>
        )
      })}

      <AddDocumentDialog open={isAddOpen} onOpenChange={setIsAddOpen} />
      <SplitChaptersDialog document={splitting} onClose={() => setSplitting(null)} />
      <ConfirmDialog
        open={deleting !== null}
        title={t.documents.deleteTitle(deleting?.title ?? '')}
        text={t.documents.deleteText(documents.filter((doc) => doc.parent_document_id === deleting?.id).length)}
        action={t.delete}
        pending={deleteMutation.isPending}
        onConfirm={() => deleting && deleteMutation.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </div>
  )
}
