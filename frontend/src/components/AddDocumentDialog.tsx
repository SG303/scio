import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from '@/components/Toaster'
import { documentsApi } from '@/services/api'
import { t } from '@/lib/i18n'
import { Choices } from '@/components/Choices'
import { SplitChaptersDialog } from '@/components/documents/SplitChaptersDialog'
import { queryKeys } from '@/lib/constants'
import type { Document } from '@/types'

export const DOC_TYPES = ['exam_objectives', 'study_guide', 'example_questions'] as const

/** The kind of one document. */
export const docTypeLabel = (type: string): string =>
  ({
    exam_objectives: t.documents.objectives,
    study_guide: t.documents.guideOne,
    example_questions: t.documents.examples,
  })[type] ?? type

const emptyForm = { title: '', doc_type: 'study_guide', content: '' }

type AddDocumentDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called with the stored document, e.g. to select it in a wizard. */
  onCreated?: (document: Document) => void
}

/**
 * Add a document by pasting text or uploading a file. Used on the Documents
 * page and inline in the create wizards, so uploading never loses wizard state.
 */
export function AddDocumentDialog({ open, onOpenChange, onCreated }: AddDocumentDialogProps) {
  const queryClient = useQueryClient()
  const [addMode, setAddMode] = useState<'text' | 'file'>('text')
  const [formData, setFormData] = useState(emptyForm)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [splitAfterUpload, setSplitAfterUpload] = useState(false)
  const [splitting, setSplitting] = useState<Document | null>(null)

  const resetForm = () => {
    setFormData(emptyForm)
    setSelectedFile(null)
    setSplitAfterUpload(false)
    setAddMode('text')
  }

  const handleCreated = (document: Document) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.documents })
    onCreated?.(document)
    onOpenChange(false)
    resetForm()
  }

  const createMutation = useMutation({
    mutationFn: documentsApi.create,
    onSuccess: handleCreated,
    // P3.1 (M8): surface failures — previously the dialog closed silently
    // or nothing happened at all
    onError: () => {
      toast.error(t.documents.createFailed)
    },
  })

  const uploadMutation = useMutation({
    mutationFn: ({ title, docType, file }: { title: string; docType: string; file: File }) =>
      documentsApi.upload(title, docType, file),
    onSuccess: (document) => {
      if (splitAfterUpload) setSplitting(document)
      handleCreated(document)
    },
    onError: () => {
      toast.error(t.documents.uploadFailed)
    },
  })

  const isSaving = createMutation.isPending || uploadMutation.isPending

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    // Inside a wizard the dialog is portalled, but React still bubbles the
    // submit event — keep it from reaching any surrounding form
    e.stopPropagation()
    if (addMode === 'file' && selectedFile) {
      uploadMutation.mutate({
        title: formData.title,
        docType: formData.doc_type,
        file: selectedFile,
      })
    } else {
      createMutation.mutate(formData)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[500px]">
          <form onSubmit={handleSubmit}>
            <DialogHeader>
              <DialogTitle>{t.documents.addTitle}</DialogTitle>
              <DialogDescription>{t.documents.addText}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <Choices
                label={t.documents.mode}
                options={[
                  { value: 'text', label: t.documents.paste },
                  { value: 'file', label: t.documents.upload },
                ]}
                value={addMode}
                onChange={setAddMode}
              />

              <div className="space-y-2">
                <Label htmlFor="document-title">{t.documents.name}</Label>
                <Input
                  id="document-title"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  placeholder={t.documents.namePlaceholder}
                  required
                />
              </div>
  
              <div className="space-y-2">
                <Label htmlFor="document-type">{t.documents.type}</Label>
                <Select
                  value={formData.doc_type}
                  onValueChange={(value) => setFormData({ ...formData, doc_type: value })}
                >
                  <SelectTrigger id="document-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DOC_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {docTypeLabel(type)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
  
              {addMode === 'text' ? (
                <div className="space-y-2">
                  <Label htmlFor="document-content">{t.documents.content}</Label>
                  <Textarea
                    id="document-content"
                    value={formData.content}
                    onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                    placeholder={t.documents.contentPlaceholder}
                    className="min-h-[200px]"
                    required
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="document-file">{t.documents.file}</Label>
                  <Input
                    id="document-file"
                    type="file"
                    accept=".pdf,.docx,.doc,.txt,.md"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                    required
                  />
                  <p className="text-[13px] text-muted-foreground">{t.documents.formats}</p>
                  <label className="mt-4 flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-brand"
                      checked={splitAfterUpload}
                      onChange={(e) => setSplitAfterUpload(e.target.checked)}
                    />
                    <span>
                      <span className="font-medium">{t.documents.splitAfter}</span>
                      <span className="block text-[13px] text-muted-foreground">{t.documents.splitAfterText}</span>
                    </span>
                  </label>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t.cancel}
              </Button>
              <Button type="submit" disabled={isSaving}>
                {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                {addMode === 'file' ? t.documents.uploadAction : t.save}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <SplitChaptersDialog document={splitting} onClose={() => setSplitting(null)} />
    </>
  )
}
