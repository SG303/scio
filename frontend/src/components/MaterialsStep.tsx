import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { OptionCard } from '@/components/OptionCard'
import { DocumentPicker } from '@/components/DocumentPicker'
import { AddDocumentDialog } from '@/components/AddDocumentDialog'
import { t } from '@/lib/i18n'
import { textButtonClass } from '@/components/List'
import { lecturesApi } from '@/services/api'
import { queryKeys } from '@/lib/constants'
import type { Document, SubjectListItem } from '@/types'

const NO_SUBJECT = 'none'

type MaterialsStepProps = {
  subjects: SubjectListItem[]
  subjectId: number | null
  /** Called with the newly chosen subject (null = no subject). */
  onSubjectChange: (subject: SubjectListItem | null) => void
  documents: Document[]
  documentIds: number[]
  onDocumentIdsChange: (ids: number[]) => void
  /** Lecture notes of the chosen subject used as study material. */
  lectureIds: number[]
  onLectureIdsChange: (ids: number[]) => void
  /** What is created, for the hint when nothing is chosen. */
  generates: 'questions' | 'cards'
  /** Optional extra field shown below the subject (e.g. template picker). */
  children?: ReactNode
  onContinue: () => void
}

/** Subject defaults are pre-selected, never exclusive: every document stays selectable. */
export function withSubjectDefaults(
  documentIds: number[],
  previous: SubjectListItem | null | undefined,
  next: SubjectListItem | null | undefined,
) {
  const previousDefaults = previous?.document_ids ?? []
  const kept = documentIds.filter((id) => !previousDefaults.includes(id))
  const added = (next?.document_ids ?? []).filter((id) => !kept.includes(id))
  return [...kept, ...added]
}

/**
 * Step 1 of the create wizards: optional subject, all documents and an inline
 * upload. Works the same with and without a subject.
 */
export function MaterialsStep({
  subjects,
  subjectId,
  onSubjectChange,
  documents,
  documentIds,
  onDocumentIdsChange,
  lectureIds,
  onLectureIdsChange,
  generates,
  children,
  onContinue,
}: MaterialsStepProps) {
  const [isAddOpen, setIsAddOpen] = useState(false)

  const { data: lectures = [] } = useQuery({
    queryKey: queryKeys.lectures(subjectId ?? undefined),
    queryFn: () => lecturesApi.list(subjectId!),
    enabled: subjectId !== null,
  })

  const handleSubjectChange = (value: string) => {
    const previous = subjects.find((s) => s.id === subjectId)
    const next = value === NO_SUBJECT ? null : subjects.find((s) => String(s.id) === value) ?? null
    onDocumentIdsChange(withSubjectDefaults(documentIds, previous, next))
    // lectures belong to one subject
    onLectureIdsChange([])
    onSubjectChange(next)
  }

  const toggleDocument = (docId: number) => {
    onDocumentIdsChange(
      documentIds.includes(docId)
        ? documentIds.filter((id) => id !== docId)
        : [...documentIds, docId]
    )
  }

  return (
    <div className="space-y-8">
        <div className="space-y-2">
          <Label htmlFor="subject">{t.optional(t.create.subject)}</Label>
          <Select
            value={subjectId !== null ? String(subjectId) : NO_SUBJECT}
            onValueChange={handleSubjectChange}
          >
            <SelectTrigger id="subject">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_SUBJECT}>{t.assign.none}</SelectItem>
              {subjects.map((subject) => (
                <SelectItem key={subject.id} value={String(subject.id)}>
                  {subject.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[13px] text-muted-foreground">
            {subjectId !== null ? t.create.subjectPicked : t.create.subjectNone}
          </p>
        </div>

        {children}

        {subjectId !== null && lectures.length > 0 && (
          <div className="space-y-2">
            <Label>{t.optional(t.create.lectures)}</Label>
            <div className="grid gap-2">
              {lectures.map((lecture) => (
                <OptionCard
                  key={lecture.id}
                  indicator="checkbox"
                  selected={lectureIds.includes(lecture.id)}
                  onClick={() =>
                    onLectureIdsChange(
                      lectureIds.includes(lecture.id)
                        ? lectureIds.filter((id) => id !== lecture.id)
                        : [...lectureIds, lecture.id]
                    )
                  }
                >
                  <span className="block font-medium">{lecture.title}</span>
                  <span className="block text-[13px] text-muted-foreground">
                    {t.notes.words(lecture.word_count)}
                  </span>
                </OptionCard>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-4">
            <Label>{t.optional(t.create.documents)}</Label>
            <button type="button" className={textButtonClass} onClick={() => setIsAddOpen(true)}>
              <Plus className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
              {t.documents.add}
            </button>
          </div>
          {documentIds.length === 0 && lectureIds.length === 0 && (
            <p className="text-[13px] text-muted-foreground">
              {generates === 'cards' ? t.create.noneCards : t.create.noneQuestions}
            </p>
          )}
          {documents.length > 0 && (
            <DocumentPicker documents={documents} selectedIds={documentIds} onToggle={toggleDocument} />
          )}
        </div>

        <Button onClick={onContinue}>{t.continue}</Button>

      <AddDocumentDialog
        open={isAddOpen}
        onOpenChange={setIsAddOpen}
        onCreated={(doc) => onDocumentIdsChange([...documentIds, doc.id])}
      />
    </div>
  )
}
