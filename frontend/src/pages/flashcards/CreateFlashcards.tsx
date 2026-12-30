import { useState, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Sparkles, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { documentsApi, modelsApi, flashcardsApi, settingsApi, subjectsApi } from '@/services/api'
import { calculateEstimatedCost, calculateFlashcardGenerationTokens, subscriptionPlan } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { SummaryList } from '@/components/SummaryList'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { StepIndicator } from '@/components/StepIndicator'
import { CostEstimate } from '@/components/CostEstimate'
import { GenerationStatus } from '@/components/GenerationStatus'
import { MaterialsStep, withSubjectDefaults } from '@/components/MaterialsStep'
import { useLectureContents } from '@/hooks/useLectureContents'
import { OptionCard, ModelOptionLabel } from '@/components/OptionCard'
import { LanguageSelect, languageLabel } from '@/components/LanguageSelect'
import { queryKeys } from '@/lib/constants'
import type { SubjectListItem } from '@/types'

const CARD_COUNT_OPTIONS = [10, 15, 20, 25, 30, 40, 50]

/** Loads subjects first, so `?subject=` can pre-fill the wizard's initial state. */
export default function CreateFlashcards() {
  const [searchParams] = useSearchParams()

  const { data: subjects = [], isLoading: subjectsLoading } = useQuery({
    queryKey: queryKeys.subjects,
    queryFn: subjectsApi.list,
  })

  const { data: appSettings, isLoading: settingsLoading } = useQuery({
    queryKey: queryKeys.settings,
    queryFn: settingsApi.get,
  })

  if (subjectsLoading || settingsLoading) {
    return <QueryState loading />
  }

  const initialSubject = subjects.find((s) => String(s.id) === searchParams.get('subject')) ?? null
  // ?lecture= comes from a lecture's "Create …" action and needs its subject
  const lectureParam = Number(searchParams.get('lecture'))
  const initialLectureIds = initialSubject && lectureParam ? [lectureParam] : []

  return (
    <CreateFlashcardsWizard
      subjects={subjects}
      initialSubject={initialSubject}
      initialLectureIds={initialLectureIds}
      defaultModelId={appSettings?.default_ai_model_id ?? 0}
    />
  )
}

function CreateFlashcardsWizard({
  subjects,
  initialSubject,
  initialLectureIds,
  defaultModelId,
}: {
  subjects: SubjectListItem[]
  initialSubject: SubjectListItem | null
  initialLectureIds: number[]
  /** Global default model (Settings); 0 = none */
  defaultModelId: number
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [step, setStep] = useState(1)
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    num_cards: 20,
    ai_model_id: initialSubject?.ai_model_id ?? defaultModelId,
    document_ids: withSubjectDefaults([], null, initialSubject),
    lecture_ids: initialLectureIds,
    // set = add the cards to this existing deck instead of creating one
    deck_id: null as number | null,
    custom_prompt: '',
    language: initialSubject?.language ?? '',
    subject_id: initialSubject?.id ?? null,
  })
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data: documents = [] } = useQuery({
    queryKey: queryKeys.documents,
    queryFn: documentsApi.list,
  })

  const { data: decks = [] } = useQuery({
    queryKey: queryKeys.flashcardDecks,
    queryFn: flashcardsApi.listDecks,
  })

  const { data: models = [] } = useQuery({
    queryKey: queryKeys.modelsAll,
    queryFn: () => modelsApi.list(true),
  })

  const selectedSubject = subjects.find((s) => s.id === formData.subject_id) ?? null
  const lectureContents = useLectureContents(formData.lecture_ids)
  const hasMaterial = formData.document_ids.length > 0 || formData.lecture_ids.length > 0

  // With a subject chosen, only its decks can receive cards
  const selectableDecks = formData.subject_id === null
    ? decks
    : decks.filter((deck) => deck.subject_id === formData.subject_id)
  const targetDeck = decks.find((deck) => deck.id === formData.deck_id) ?? null

  const handleSubjectChange = (subject: SubjectListItem | null) => {
    setFormData((prev) => ({
      ...prev,
      subject_id: subject?.id ?? null,
      ...(prev.deck_id !== null &&
        subject !== null &&
        decks.find((deck) => deck.id === prev.deck_id)?.subject_id !== subject.id
        ? { deck_id: null, title: '' }
        : {}),
      // the subject's model replaces only an empty choice or the global default
      ai_model_id:
        prev.ai_model_id && prev.ai_model_id !== defaultModelId
          ? prev.ai_model_id
          : subject?.ai_model_id || defaultModelId,
      // same for the language: a choice the user made is kept
      language:
        prev.language === (subjects.find((s) => s.id === prev.subject_id)?.language ?? '')
          ? subject?.language ?? ''
          : prev.language,
    }))
  }

  const chooseNewDeck = () => setFormData((prev) => ({ ...prev, deck_id: null, title: '' }))

  const chooseExistingDeck = (deckId: number | null) => {
    const deck = decks.find((d) => d.id === deckId)
    setFormData((prev) => ({
      ...prev,
      deck_id: deck?.id ?? null,
      // the deck keeps its title; the language defaults to the deck's own
      title: deck?.title ?? '',
      language: deck?.language ?? prev.language,
    }))
  }

  const handleGenerate = async () => {
    setError(null)
    setIsGenerating(true)

    try {
      // P5.2: deck + cards in one call — a failed generation no longer
      // leaves an empty deck behind
      const result = await flashcardsApi.createAndGenerateDeck({
        title: formData.title,
        description: formData.description || undefined,
        ai_model_id: formData.ai_model_id,
        document_ids: formData.document_ids.length > 0 ? formData.document_ids : undefined,
        lecture_ids: formData.lecture_ids,
        custom_prompt: formData.custom_prompt || undefined,
        language: formData.language || undefined,
        num_cards: formData.num_cards,
        subject_id: formData.subject_id,
        deck_id: formData.deck_id,
      })

      // Refresh the deck list so it shows the new deck when the user
      // navigates back (staleTime 5 min would otherwise serve stale data)
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardStats })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDeck(result.deck.id.toString()) })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardCards(result.deck.id.toString()) })
      const deckSubjectId = result.deck.subject_id
      if (deckSubjectId !== null) {
        queryClient.invalidateQueries({ queryKey: queryKeys.subjects })
        queryClient.invalidateQueries({ queryKey: queryKeys.subject(deckSubjectId) })
      }

      // Navigate to the deck
      navigate(`/flashcards/${result.deck.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : t.create.cardsFailed)
      setIsGenerating(false)
    }
  }

  const canProceedStep2 = formData.title && models.some((m) => m.id === formData.ai_model_id)

  // Calculate estimated cost
  const estimates = useMemo(() => {
    if (formData.ai_model_id === 0) return null

    const selectedModel = models.find(m => m.id === formData.ai_model_id)
    if (!selectedModel) return null

    const documentContents = formData.document_ids
      .map((id) => documents.find((d) => d.id === id)?.content || '')
      .concat(lectureContents)
    const { inputTokens, outputTokens, numBatches } = calculateFlashcardGenerationTokens(
      documentContents,
      formData.num_cards
    )

    // Context usage is per batch (each call must fit in the window)
    const contextLimit = selectedModel.context_length || 128000
    const contextUsage = ((inputTokens + outputTokens) / numBatches / contextLimit) * 100

    const hasPricing = selectedModel.pricing?.prompt && selectedModel.pricing?.completion
    // OpenRouter prices are per token — same calculation as CreateTest
    const { estimatedCost } = calculateEstimatedCost(inputTokens, outputTokens, selectedModel)

    return {
      inputTokens,
      outputTokens,
      estimatedCost,
      contextUsage,
      contextLimit,
      hasPricing,
      subscriptionPlan: subscriptionPlan(selectedModel.openrouter_id),
      numBatches,
    }
  }, [formData.document_ids, formData.ai_model_id, formData.num_cards, documents, models, lectureContents])

  const selectedModelName = models.find((m) => m.id === formData.ai_model_id)?.name

  return (
    <div className="space-y-8">
      <PageHeader
        title={t.create.deckTitle}
      />

      <StepIndicator steps={[t.create.stepMaterials, t.create.stepSettings, t.create.stepGenerate]} current={step} />

      {/* Step 1: Subject and documents */}
      {step === 1 && (
        <MaterialsStep
          subjects={subjects}
          subjectId={formData.subject_id}
          onSubjectChange={handleSubjectChange}
          documents={documents}
          documentIds={formData.document_ids}
          onDocumentIdsChange={(ids) => setFormData((prev) => ({ ...prev, document_ids: ids }))}
          lectureIds={formData.lecture_ids}
          onLectureIdsChange={(ids) => setFormData((prev) => ({ ...prev, lecture_ids: ids }))}
          generates="cards"
          onContinue={() => setStep(2)}
        />
      )}

      {/* Step 2: Configure */}
      {step === 2 && (
        <div className="space-y-8">
            <div className="space-y-2">
              <Label>{t.create.where}</Label>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t.create.targetDeck}>
                <OptionCard indicator="radio" selected={formData.deck_id === null} onClick={chooseNewDeck}>
                  <span className="font-medium">{t.create.deckNew}</span>
                </OptionCard>
                <OptionCard
                  indicator="radio"
                  selected={formData.deck_id !== null}
                  onClick={() => chooseExistingDeck(formData.deck_id ?? selectableDecks[0]?.id ?? null)}
                  disabled={selectableDecks.length === 0}
                >
                  <span className="font-medium">{t.create.deckExisting}</span>
                  {selectableDecks.length === 0 && (
                    <p className="text-[13px] text-muted-foreground">{t.create.deckNoneYet}</p>
                  )}
                </OptionCard>
              </div>
              {targetDeck && (
                <Select value={String(targetDeck.id)} onValueChange={(v) => chooseExistingDeck(Number(v))}>
                  <SelectTrigger aria-label={t.create.deck}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {selectableDecks.map((deck) => (
                      <SelectItem key={deck.id} value={String(deck.id)}>
                        {t.create.deckOption(deck.title, deck.total_cards)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {targetDeck === null && (
            <>
            <div className="space-y-2">
              <Label htmlFor="title">{t.create.deckName}</Label>
              <Input
                id="title"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                placeholder={t.create.testNamePlaceholder}
              />
              {!hasMaterial && (
                <p className="text-[13px] text-muted-foreground">
                  {t.create.topicHint}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">{t.optional(t.create.deckDescription)}</Label>
              <Textarea
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                rows={2}
              />
            </div>
            </>
            )}

            <div className="space-y-2">
              <Label htmlFor="num_cards">{t.create.cardCount}</Label>
              <Select
                value={String(formData.num_cards)}
                onValueChange={(v) => setFormData({ ...formData, num_cards: parseInt(v) })}
              >
                <SelectTrigger id="num_cards">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CARD_COUNT_OPTIONS.map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {t.create.cardOption(n)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>{t.models.label}</Label>
              <div className="grid gap-2" role="radiogroup" aria-label={t.models.label}>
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

            <LanguageSelect
              id="language"
              value={formData.language}
              onChange={(language) => setFormData({ ...formData, language })}
              hint={t.create.languageHintCards}
            />

            <div className="space-y-2">
              <Label htmlFor="custom_prompt">{t.optional(t.templates.prompt)}</Label>
              <Textarea
                id="custom_prompt"
                value={formData.custom_prompt}
                onChange={(e) => setFormData({ ...formData, custom_prompt: e.target.value })}
                placeholder={t.templates.promptPlaceholder}
                rows={3}
              />
            </div>

            <div className="flex items-center gap-3">
              <Button onClick={() => setStep(3)} disabled={!canProceedStep2}>
                {t.continue}
              </Button>
              <Button variant="outline" onClick={() => setStep(1)}>
                {t.back}
              </Button>
            </div>
        </div>
      )}

      {/* Step 3: Generate */}
      {step === 3 && (
        <div className="space-y-8">
            <SummaryList
              rows={[
                [targetDeck ? t.create.summaryAddTo : t.create.summaryTitle, formData.title],
                [
                  t.create.subject,
                  (targetDeck ? subjects.find((s) => s.id === targetDeck.subject_id) : selectedSubject)?.title ??
                    t.assign.none,
                ],
                [
                  t.create.documents,
                  formData.document_ids.length || (hasMaterial ? t.create.summaryNone : t.create.summaryTopic),
                ],
                formData.lecture_ids.length > 0 && [t.create.lectures, formData.lecture_ids.length],
                [t.create.summaryCards, formData.num_cards],
                [t.models.label, selectedModelName],
                [t.create.language, languageLabel(formData.language)],
              ]}
            />

            {/* Cost Estimation */}
            {estimates && (
              <CostEstimate estimates={estimates} />
            )}

            {error && (
              <div className="text-destructive" role="alert">
                {error}
              </div>
            )}

            {/* Flashcard generation reports no batch progress — static waiting panel */}
            {isGenerating && <GenerationStatus progress={null} />}

            <div className="flex items-center gap-3">
              <Button onClick={handleGenerate} disabled={isGenerating}>
                {isGenerating ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    {t.create.generating}
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 mr-2" />
                    {t.create.generateCards}
                  </>
                )}
              </Button>
              <Button variant="outline" onClick={() => setStep(2)} disabled={isGenerating}>
                {t.back}
              </Button>
            </div>
        </div>
      )}
    </div>
  )
}
