import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from '@/components/Toaster'
import {
  Plus,
  Trash2,
  Loader2,
  Copy,
  ChevronDown,
  ChevronUp,
  Pencil,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { documentsApi, modelsApi, testsApi } from '@/services/api'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { CHOICES_COUNT_OPTIONS, QUESTION_COUNT_OPTIONS, DEFAULT_NUM_QUESTIONS, DEFAULT_NUM_CHOICES, queryKeys } from '@/lib/constants'
import { ScoreSparkline } from '@/components/ScoreSparkline'
import { QueryState } from '@/components/QueryState'
import { PageHeader } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { List, ListRow, RowActions, RowText, textButtonClass } from '@/components/List'
import { SummaryList } from '@/components/SummaryList'
import { StepIndicator } from '@/components/StepIndicator'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { OptionCard, ModelOptionLabel } from '@/components/OptionCard'
import { DocumentPicker } from '@/components/DocumentPicker'
import type { TestConfig } from '@/types'

export default function TestTemplates() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  
  // State for create/edit template dialog
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<TestConfig | null>(null)
  const [createStep, setCreateStep] = useState(1)
  const [formData, setFormData] = useState({
    title: '',
    num_questions: DEFAULT_NUM_QUESTIONS,
    num_choices: DEFAULT_NUM_CHOICES,
    ai_model_id: 0,
    document_ids: [] as number[],
    custom_prompt: '',
  })
  
  // State for expanded templates (to show custom prompt)
  const [expandedTemplates, setExpandedTemplates] = useState<Set<number>>(new Set())
  
  // Template awaiting delete confirmation
  const [deletingTemplate, setDeletingTemplate] = useState<TestConfig | null>(null)
  
  // Queries
  const { data: templates = [], isLoading, error: templatesError, refetch: refetchTemplates } = useQuery({
    queryKey: queryKeys.templates,
    queryFn: testsApi.listTemplates,
  })
  
  const { data: documents = [] } = useQuery({
    queryKey: queryKeys.documents,
    queryFn: documentsApi.list,
  })
  
  const { data: models = [] } = useQuery({
    queryKey: queryKeys.modelsAll,
    queryFn: () => modelsApi.list(true),
  })
  
  // P5.1: score history per template for the sparkline cards.
  // With few templates a query per template is cheap and keeps the code simple.
  const { data: templatesWithTests = [] } = useQuery({
    queryKey: ['templates-with-scores', templates],
    queryFn: async () =>
      Promise.all(
        templates.map(async (tpl) => {
          const scores = await testsApi.getConfigScores(tpl.id)
          return { templateId: tpl.id, scores }
        })
      ),
    enabled: templates.length > 0,
    placeholderData: templates.map((tpl) => ({ templateId: tpl.id, scores: [] as number[] })),
  })
  const scoresByTemplate = new Map(templatesWithTests.map((t) => [t.templateId, t.scores]))
  
  // Mutations
  const createMutation = useMutation({
    mutationFn: testsApi.createTemplate,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.templates })
      setShowCreateDialog(false)
      resetForm()
    },
  })
  
  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: typeof formData }) =>
      testsApi.updateTemplate(id, {
        ...data,
        custom_prompt: data.custom_prompt || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.templates })
      setShowCreateDialog(false)
      resetForm()
    },
  })
  
  const deleteMutation = useMutation({
    mutationFn: testsApi.deleteTemplate,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.templates })
      // legacy tests attached to the template are deleted with it
      queryClient.invalidateQueries({ queryKey: queryKeys.tests })
      setDeletingTemplate(null)
    },
    onError: () => {
      toast.error(t.templates.deleteFailed)
    },
  })
  
  const resetForm = () => {
    setFormData({
      title: '',
      num_questions: 10,
      num_choices: 4,
      ai_model_id: 0,
      document_ids: [],
      custom_prompt: '',
    })
    setCreateStep(1)
    setEditingTemplate(null)
  }
  
  const handleDocumentToggle = (docId: number) => {
    setFormData((prev) => ({
      ...prev,
      document_ids: prev.document_ids.includes(docId)
        ? prev.document_ids.filter((id) => id !== docId)
        : [...prev.document_ids, docId],
    }))
  }
  
  // P3.1 (M5): surface failures — previously these awaited mutations
  // rejected unhandled and the dialog just stayed open
  const handleCreateTemplate = async () => {
    try {
      await createMutation.mutateAsync({
        ...formData,
        custom_prompt: formData.custom_prompt || null,
      })
    } catch {
      toast.error(t.templates.createFailed)
    }
  }
  
  const handleUpdateTemplate = async () => {
    if (!editingTemplate) return
    try {
      await updateMutation.mutateAsync({
        id: editingTemplate.id,
        data: formData,
      })
    } catch {
      toast.error(t.templates.saveFailed)
    }
  }
  
  const handleOpenEditDialog = (template: TestConfig) => {
    setEditingTemplate(template)
    setFormData({
      title: template.title,
      num_questions: template.num_questions,
      num_choices: template.num_choices,
      ai_model_id: template.ai_model_id,
      document_ids: template.document_ids,
      custom_prompt: template.custom_prompt || '',
    })
    setCreateStep(1)
    setShowCreateDialog(true)
  }
  
  const toggleExpanded = (templateId: number) => {
    setExpandedTemplates((prev) => {
      const next = new Set(prev)
      if (next.has(templateId)) {
        next.delete(templateId)
      } else {
        next.add(templateId)
      }
      return next
    })
  }
  
  const getModelName = (modelId: number) => {
    const model = models.find((m) => m.id === modelId)
    return model?.name || t.templates.unknownModel
  }
  
  const canProceedStep2 = formData.ai_model_id > 0 && formData.title.trim() !== ''
  
  // P3.3 pattern: a failed query is an error, not an empty template list
  if (isLoading || templatesError) {
    return <QueryState loading={isLoading} error={templatesError} onRetry={refetchTemplates} />
  }

  return (
    <div>
      <PageHeader
        back={{ to: '/settings', label: t.nav.settings }}
        title={t.templates.title}
        description={t.templates.intro}
        actions={
          templates.length > 0 && (
            <Button variant="outline" onClick={() => setShowCreateDialog(true)}>
              <Plus className="h-4 w-4 mr-2" />
              {t.templates.add}
            </Button>
          )
        }
      />

      {templates.length === 0 ? (
        <EmptyState
          icon={Copy}
          title={t.templates.empty}
          description={t.templates.emptyText}
          className="mt-6"
          action={
            <Button onClick={() => setShowCreateDialog(true)}>
              <Plus className="h-4 w-4 mr-2" />
              {t.templates.add}
            </Button>
          }
        />
      ) : (
          <List className="mt-6">
            {templates.map((template) => {
              // P5.1: score trend from completed tests of this template
              const scores = scoresByTemplate.get(template.id) ?? []
              const isExpanded = expandedTemplates.has(template.id)
              return (
                <div key={template.id}>
                  <ListRow>
                    <RowText
                      title={template.title}
                      details={[
                        t.count.questions(template.num_questions),
                        t.count.choices(template.num_choices),
                        getModelName(template.ai_model_id),
                        template.document_ids.length > 0
                          ? t.count.documents(template.document_ids.length)
                          : t.templates.topicOnly,
                      ].join(', ')}
                    />
                    {scores.length >= 2 && (
                      <div
                        className="hidden shrink-0 items-center gap-3 text-muted-foreground md:flex"
                      >
                        <ScoreSparkline scores={scores} />
                        <span className="text-[13px]">
                          {t.templates.lastScore} {t.percent(scores[scores.length - 1])}
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      className={cn(textButtonClass, 'shrink-0')}
                      onClick={() => navigate(`/create?template=${template.id}`)}
                    >
                      {t.templates.use}
                    </button>
                    <RowActions label={t.moreFor(template.title)}>
                      <DropdownMenuItem onClick={() => handleOpenEditDialog(template)}>
                        <Pencil className="h-4 w-4 mr-2" />
                        {t.edit}
                      </DropdownMenuItem>
                      {template.custom_prompt && (
                        <DropdownMenuItem onClick={() => toggleExpanded(template.id)}>
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4 mr-2" />
                          ) : (
                            <ChevronDown className="h-4 w-4 mr-2" />
                          )}
                          {isExpanded ? t.templates.hidePrompt : t.templates.showPrompt}
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onClick={() => setDeletingTemplate(template)}
                      >
                        <Trash2 className="h-4 w-4 mr-2" />
                        {t.delete}
                      </DropdownMenuItem>
                    </RowActions>
                  </ListRow>
                  {template.custom_prompt && isExpanded && (
                    <p className="max-w-[65ch] whitespace-pre-wrap pb-4 text-[15px] leading-relaxed">
                      {template.custom_prompt}
                    </p>
                  )}
                </div>
              )
            })}
          </List>
      )}

      {/* Create Template Dialog */}
      <Dialog open={showCreateDialog} onOpenChange={(open) => {
        setShowCreateDialog(open)
        if (!open) resetForm()
      }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingTemplate ? t.templates.editTitle : t.templates.createTitle}</DialogTitle>
            <DialogDescription>{t.templates.intro}</DialogDescription>
          </DialogHeader>
          
          <StepIndicator
            steps={[t.templates.stepDocuments, t.templates.stepSettings, t.templates.prompt]}
            current={createStep}
            className="py-2"
          />
          
          {/* Step 1: Select Documents */}
          {createStep === 1 && (
            <div className="space-y-4">
              {documents.length === 0 ? (
                <EmptyState title={t.templates.noDocuments} description={t.templates.noDocumentsText} />
              ) : (
                <>
                  {formData.document_ids.length === 0 && (
                    <p className="text-muted-foreground">{t.templates.noneSelected}</p>
                  )}
                  <DocumentPicker
                    documents={documents}
                    selectedIds={formData.document_ids}
                    onToggle={handleDocumentToggle}
                    className="max-h-60 overflow-y-auto p-0.5"
                  />
                </>
              )}
            </div>
          )}
          
          {/* Step 2: Configure */}
          {createStep === 2 && (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="title">{t.templates.name}</Label>
                <Input
                  id="title"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  placeholder={t.templates.namePlaceholder}
                />
              </div>
              
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>{t.templates.questions}</Label>
                  <Select
                    value={String(formData.num_questions)}
                    onValueChange={(v) => setFormData({ ...formData, num_questions: parseInt(v) })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {QUESTION_COUNT_OPTIONS.map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {t.count.questions(n)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                
                <div className="space-y-2">
                  <Label>{t.templates.choices}</Label>
                  <Select
                    value={String(formData.num_choices)}
                    onValueChange={(v) => setFormData({ ...formData, num_choices: parseInt(v) })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CHOICES_COUNT_OPTIONS.map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {t.count.choices(n)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              
              <div className="space-y-2">
                <Label>{t.models.label}</Label>
                <div className="grid max-h-56 gap-2 overflow-y-auto p-0.5" role="radiogroup" aria-label={t.models.label}>
                  {models.map((model) => (
                    <OptionCard
                      key={model.id}
                      indicator="radio"
                      selected={formData.ai_model_id === model.id}
                      onClick={() => setFormData({ ...formData, ai_model_id: model.id })}
                    >
                      <ModelOptionLabel model={model} />
                    </OptionCard>
                  ))}
                </div>
              </div>
            </div>
          )}
          
          {/* Step 3: Custom Prompt */}
          {createStep === 3 && (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="custom_prompt">{t.optional(t.templates.prompt)}</Label>
                <Textarea
                  id="custom_prompt"
                  value={formData.custom_prompt}
                  onChange={(e) => setFormData({ ...formData, custom_prompt: e.target.value })}
                  placeholder={t.templates.promptPlaceholder}
                  rows={6}
                />
                <p className="text-[13px] text-muted-foreground">{t.templates.promptNote}</p>
              </div>
              
              <SummaryList
                title={t.templates.summary}
                rows={[
                  [t.templates.summaryName, formData.title],
                  [t.templates.stepDocuments, formData.document_ids.length || t.templates.topicOnly],
                  [t.templates.questions, formData.num_questions],
                  [t.models.label, getModelName(formData.ai_model_id)],
                ]}
              />
            </div>
          )}
          
          <DialogFooter>
            {createStep > 1 && (
              <Button variant="outline" onClick={() => setCreateStep(createStep - 1)}>
                {t.back}
              </Button>
            )}
            {createStep < 3 ? (
              <Button
                onClick={() => setCreateStep(createStep + 1)}
                disabled={createStep === 2 && !canProceedStep2}
              >
                {t.continue}
              </Button>
            ) : (
              <Button
                onClick={editingTemplate ? handleUpdateTemplate : handleCreateTemplate}
                disabled={createMutation.isPending || updateMutation.isPending}
              >
                {createMutation.isPending || updateMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    {editingTemplate ? t.saving : t.templates.creating}
                  </>
                ) : (
                  editingTemplate ? t.save : t.templates.create
                )}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      
      <ConfirmDialog
        open={deletingTemplate !== null}
        title={t.templates.deleteTitle(deletingTemplate?.title ?? '')}
        text={t.templates.deleteText(deletingTemplate?.test_count ?? 0)}
        action={t.delete}
        pending={deleteMutation.isPending}
        onConfirm={() => deletingTemplate && deleteMutation.mutate(deletingTemplate.id)}
        onClose={() => setDeletingTemplate(null)}
      />
    </div>
  )
}
