import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { documentsApi, modelsApi, subjectsApi } from '@/services/api'
import { t } from '@/lib/i18n'
import { toast } from '@/components/Toaster'
import { SummaryList } from '@/components/SummaryList'
import { StepIndicator } from '@/components/StepIndicator'
import { LanguageSelect, languageLabel } from '@/components/LanguageSelect'
import { OptionCard, ModelOptionLabel } from '@/components/OptionCard'
import { DocumentPicker } from '@/components/DocumentPicker'
import type { SubjectListItem } from '@/types'
import { queryKeys } from '@/lib/constants'

interface CreateSubjectDialogProps {
  open: boolean
  onClose: () => void
  editingSubject?: SubjectListItem | null
}

export default function CreateSubjectDialog({
  open,
  onClose,
  editingSubject,
}: CreateSubjectDialogProps) {
  const queryClient = useQueryClient()
  const [step, setStep] = useState(1)
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    ai_model_id: null as number | null,
    language: '',
    document_ids: [] as number[],
  })

  const { data: documents = [] } = useQuery({
    queryKey: queryKeys.documents,
    queryFn: documentsApi.list,
  })

  const { data: models = [] } = useQuery({
    queryKey: queryKeys.modelsAll,
    queryFn: () => modelsApi.list(true),
  })

  const createMutation = useMutation({
    mutationFn: subjectsApi.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.subjects })
      handleClose()
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t.subjects.createFailed)
    },
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: { title: string; description: string | null; ai_model_id: number | null; language: string | null; document_ids: number[] | null } }) =>
      subjectsApi.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.subjects })
      handleClose()
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t.subjects.saveFailed)
    },
  })

  // P2.2: form and step are adjusted during render when the dialog inputs
  // (editingSubject / open) change (React docs: "Adjusting state when a prop
  // changes") instead of a setState-in-effect cascade. The previous-props
  // snapshot makes the adjustment one-shot per change and terminates before
  // commit; behaviour is identical to the former effect, including the
  // reset when the dialog closes or reopens.
  const [syncedProps, setSyncedProps] = useState<{
    editingSubject: SubjectListItem | null | undefined
    open: boolean
  }>({ editingSubject: undefined, open: false })
  if (syncedProps.editingSubject !== editingSubject || syncedProps.open !== open) {
    setSyncedProps({ editingSubject, open })
    if (editingSubject) {
      setFormData({
        title: editingSubject.title,
        description: editingSubject.description || '',
        ai_model_id: editingSubject.ai_model_id,
        language: editingSubject.language ?? '',
        document_ids: editingSubject.document_ids || [],
      })
    } else {
      setFormData({
        title: '',
        description: '',
        ai_model_id: null,
        language: '',
        document_ids: [],
      })
    }
    setStep(1)
  }

  const handleClose = () => {
    setFormData({
      title: '',
      description: '',
      ai_model_id: null,
      language: '',
      document_ids: [],
    })
    setStep(1)
    onClose()
  }

  const handleDocumentToggle = (docId: number) => {
    setFormData((prev) => ({
      ...prev,
      document_ids: prev.document_ids.includes(docId)
        ? prev.document_ids.filter((id) => id !== docId)
        : [...prev.document_ids, docId],
    }))
  }

  const handleSubmit = () => {
    const data = {
      title: formData.title,
      description: formData.description || null,
      ai_model_id: formData.ai_model_id,
      language: formData.language || null,
      document_ids: formData.document_ids.length > 0 ? formData.document_ids : null,
    }

    if (editingSubject) {
      updateMutation.mutate({ id: editingSubject.id, data })
    } else {
      createMutation.mutate(data)
    }
  }

  const canProceedStep2 = formData.title.trim() !== ''
  const isSubmitting = createMutation.isPending || updateMutation.isPending

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editingSubject ? t.subjects.editTitle : t.subjects.createTitle}
          </DialogTitle>
          <DialogDescription>{t.subjects.formText}</DialogDescription>
        </DialogHeader>

        <StepIndicator steps={[t.subjects.stepDetails, t.subjects.stepDocuments, t.subjects.stepModel]} current={step} className="py-2" />

        {/* Step 1: Details */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="title">{t.subjects.name}</Label>
              <Input
                id="title"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                placeholder={t.subjects.namePlaceholder}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">{t.optional(t.subjects.description)}</Label>
              <Textarea
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder={t.subjects.descriptionPlaceholder}
                rows={3}
              />
            </div>
          </div>
        )}

        {/* Step 2: Documents */}
        {step === 2 && (
          <div className="space-y-4">
            <p className="text-muted-foreground">
              {documents.length === 0 ? t.subjects.noDocumentsYet : t.subjects.documentsText}
            </p>
            {documents.length > 0 && (
              <DocumentPicker
                documents={documents}
                selectedIds={formData.document_ids}
                onToggle={handleDocumentToggle}
                className="max-h-60 overflow-y-auto p-0.5"
              />
            )}
          </div>
        )}

        {/* Step 3: AI Model */}
        {step === 3 && (
          <div className="space-y-4">
            <p className="text-muted-foreground">{t.subjects.modelText}</p>
            <div className="grid max-h-60 gap-2 overflow-y-auto p-0.5" role="radiogroup" aria-label={t.subjects.model}>
              {models.map((model) => (
                <OptionCard
                  key={model.id}
                  indicator="radio"
                  selected={formData.ai_model_id === model.id}
                  onClick={() =>
                    setFormData({
                      ...formData,
                      ai_model_id: formData.ai_model_id === model.id ? null : model.id,
                    })
                  }
                >
                  <ModelOptionLabel model={model} />
                </OptionCard>
              ))}
            </div>

            <LanguageSelect
              id="subject-language"
              value={formData.language}
              onChange={(language) => setFormData({ ...formData, language })}
              hint={t.subjects.languageHint}
            />

            <SummaryList
              title={t.subjects.summary}
              rows={[
                [t.subjects.summaryName, formData.title],
                [t.subjects.stepDocuments, formData.document_ids.length || t.create.summaryNone],
                [t.subjects.model, models.find((m) => m.id === formData.ai_model_id)?.name ?? t.create.summaryNone],
                [t.create.language, languageLabel(formData.language)],
              ]}
            />
          </div>
        )}

        <DialogFooter>
          {step > 1 && (
            <Button variant="outline" onClick={() => setStep(step - 1)} disabled={isSubmitting}>
              {t.back}
            </Button>
          )}
          {step < 3 ? (
            <Button onClick={() => setStep(step + 1)} disabled={step === 1 && !canProceedStep2}>
              {t.continue}
            </Button>
          ) : (
            <Button onClick={handleSubmit} disabled={isSubmitting}>
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  {editingSubject ? t.saving : t.subjects.creating}
                </>
              ) : editingSubject ? (
                t.save
              ) : (
                t.subjects.create
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

