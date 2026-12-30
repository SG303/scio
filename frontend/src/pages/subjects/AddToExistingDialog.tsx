import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Sparkles, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
import { t } from '@/lib/i18n'
import { modelsApi, subjectsApi } from '@/services/api'
import { GenerationStatus } from '@/components/GenerationStatus'
import { OptionCard, ModelOptionLabel } from '@/components/OptionCard'
import { QUESTION_COUNT_OPTIONS, queryKeys } from '@/lib/constants'
import type { TestConfigInSubject, FlashcardDeckInSubject } from '@/types'

const CARD_COUNT_OPTIONS = [5, 10, 15, 20, 25, 30]

interface AddToExistingDialogProps {
  onClose: () => void
  subjectId: number
  type: 'test' | 'deck'
  item: TestConfigInSubject | FlashcardDeckInSubject
  defaultAiModelId: number | null
}

export default function AddToExistingDialog({
  onClose,
  subjectId,
  type,
  item,
  defaultAiModelId,
}: AddToExistingDialogProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  
  const [count, setCount] = useState(10)
  const [aiModelId, setAiModelId] = useState(defaultAiModelId)
  const [customPrompt, setCustomPrompt] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data: models = [] } = useQuery({
    queryKey: queryKeys.modelsAll,
    queryFn: () => modelsApi.list(true),
  })

  const addQuestionsMutation = useMutation({
    mutationFn: () => subjectsApi.addQuestions(subjectId, item.id, {
      num_questions: count,
      ai_model_id: aiModelId,
      custom_prompt: customPrompt || undefined,
    }),
    onSuccess: (test) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.subject(subjectId.toString()) })
      queryClient.invalidateQueries({ queryKey: queryKeys.subjects })
      handleClose()
      navigate(`/test/${test.id}`)
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : t.create.addQuestionsFailed)
      setIsGenerating(false)
    },
  })

  const addCardsMutation = useMutation({
    mutationFn: () => subjectsApi.addCards(subjectId, item.id, {
      num_cards: count,
      ai_model_id: aiModelId,
      custom_prompt: customPrompt || undefined,
    }),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.subject(subjectId.toString()) })
      queryClient.invalidateQueries({ queryKey: queryKeys.subjects })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardCards(item.id.toString()) })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDeck(item.id.toString()) })
      handleClose()
      navigate(`/flashcards/${response.deck_id}`)
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : t.create.addCardsFailed)
      setIsGenerating(false)
    },
  })

  const handleClose = () => {
    setCount(10)
    setAiModelId(defaultAiModelId)
    setCustomPrompt('')
    setError(null)
    setIsGenerating(false)
    onClose()
  }

  const handleGenerate = () => {
    setError(null)
    setIsGenerating(true)
    
    if (type === 'test') {
      addQuestionsMutation.mutate()
    } else {
      addCardsMutation.mutate()
    }
  }

  const canGenerate = aiModelId !== null

  return (
    <Dialog open onOpenChange={handleClose}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {type === 'test' ? t.create.addQuestionsTo(item.title) : t.create.addCardsTo(item.title)}
          </DialogTitle>
          <DialogDescription>{t.create.addText}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {/* Count Selection */}
          <div className="space-y-2">
            <Label htmlFor="add-count">{type === 'test' ? t.templates.questions : t.create.cardCount}</Label>
            <Select value={String(count)} onValueChange={(v) => setCount(parseInt(v))}>
              <SelectTrigger id="add-count">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(type === 'test' ? QUESTION_COUNT_OPTIONS.slice(0, -2) : CARD_COUNT_OPTIONS).map(
                  (n) => (
                    <SelectItem key={n} value={String(n)}>
                      {type === 'test' ? t.count.questions(n) : t.count.cards(n)}
                    </SelectItem>
                  )
                )}
              </SelectContent>
            </Select>
          </div>

          {/* AI Model */}
          <div className="space-y-2">
            <Label>{t.models.label}</Label>
            <div className="grid max-h-56 gap-2 overflow-y-auto p-0.5" role="radiogroup" aria-label={t.models.label}>
              {models.map((model) => (
                <OptionCard
                  key={model.id}
                  indicator="radio"
                  selected={aiModelId === model.id}
                  onClick={() => setAiModelId(model.id)}
                >
                  <ModelOptionLabel model={model} />
                </OptionCard>
              ))}
            </div>
          </div>

          {/* Custom Prompt */}
          <div className="space-y-2">
            <Label htmlFor="custom_prompt">{t.optional(t.templates.prompt)}</Label>
            <Textarea
              id="custom_prompt"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder={t.templates.promptPlaceholder}
              rows={2}
            />
          </div>

          {error && (
            <div className="text-destructive" role="alert">
              {error}
            </div>
          )}

          {isGenerating && <GenerationStatus progress={null} />}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handleClose} disabled={isGenerating}>
            {t.cancel}
          </Button>
          <Button onClick={handleGenerate} disabled={!canGenerate || isGenerating}>
            {isGenerating ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                {t.create.generating}
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4 mr-2" />
                {type === 'test' ? t.subjects.addQuestions : t.subjects.addCards}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

