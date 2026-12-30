import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { t } from '@/lib/i18n'
import { flashcardsApi } from '@/services/api'
import { explanationErrorMessage } from '@/components/flashcards/ExplanationPanel'

export interface CardContent {
  front: string
  back: string
}

interface EditCardDialogProps {
  cardId: number
  initial: CardContent
  onClose: () => void
  onSaved: (content: CardContent) => void
}

/** Edit front and back of the card being studied (mounted while open). */
export function EditCardDialog({ cardId, initial, onClose, onSaved }: EditCardDialogProps) {
  const queryClient = useQueryClient()
  const [front, setFront] = useState(initial.front)
  const [back, setBack] = useState(initial.back)

  const save = useMutation({
    mutationFn: (content: CardContent) => flashcardsApi.updateCard(cardId, content),
    onSuccess: (card) => {
      // Deck card lists show the new text (the study queue is patched locally)
      queryClient.invalidateQueries({ queryKey: ['flashcard-cards'] })
      onSaved({ front: card.front, back: card.back })
    },
  })

  const canSave = front.trim() !== '' && back.trim() !== '' && !save.isPending

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader className="text-left">
          <DialogTitle>{t.deck.editCardTitle}</DialogTitle>
          <DialogDescription>{t.explain.editText}</DialogDescription>
        </DialogHeader>
        <form
          id="edit-study-card"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (canSave) save.mutate({ front: front.trim(), back: back.trim() })
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="study-card-front">{t.deck.front}</Label>
            <Textarea id="study-card-front" value={front} onChange={(e) => setFront(e.target.value)} rows={3} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="study-card-back">{t.deck.back}</Label>
            <Textarea id="study-card-back" value={back} onChange={(e) => setBack(e.target.value)} rows={4} />
          </div>
          {save.isError && (
            <p className="text-destructive" role="alert">
              {t.explain.cardNotSaved(explanationErrorMessage(save.error))}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button type="submit" form="edit-study-card" disabled={!canSave}>
            {save.isPending ? t.saving : t.explain.saveCard}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
