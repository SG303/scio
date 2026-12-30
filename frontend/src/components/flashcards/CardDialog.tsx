import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { textButtonClass } from '@/components/List'
import { toast } from '@/components/Toaster'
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
import { queryKeys } from '@/lib/constants'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { flashcardsApi } from '@/services/api'
import type { Flashcard } from '@/types'

type CardDialogProps = {
  deckId: number
  /** The card to edit; null for a new one. */
  card: Flashcard | null
  onClose: () => void
}

/** A new card, or editing and deleting one; mounted while open. */
export function CardDialog({ deckId, card, onClose }: CardDialogProps) {
  const queryClient = useQueryClient()
  const [front, setFront] = useState(card?.front ?? '')
  const [back, setBack] = useState(card?.back ?? '')
  const [deleting, setDeleting] = useState(false)

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.flashcardCards(deckId) })
    queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDeck(deckId) })
    queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
    onClose()
  }
  const failed = (fallback: string) => (err: Error) => {
    toast.error(err.message || fallback)
  }

  const save = useMutation({
    mutationFn: (content: { front: string; back: string }) =>
      card ? flashcardsApi.updateCard(card.id, content) : flashcardsApi.createCard(deckId, content),
    onSuccess: refresh,
    onError: failed(card ? t.deck.saveFailed : t.deck.addFailed),
  })
  const remove = useMutation({
    mutationFn: () => flashcardsApi.deleteCard(card!.id),
    onSuccess: refresh,
    onError: failed(t.deck.cardDeleteFailed),
  })

  if (deleting) {
    return (
      <ConfirmDialog
        open
        title={t.deck.cardDeleteTitle}
        text={t.deck.cardDeleteText}
        action={t.delete}
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
        onClose={() => setDeleting(false)}
      />
    )
  }

  const canSave = front.trim() !== '' && back.trim() !== '' && !save.isPending
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={card ? undefined : ''}>
        <DialogHeader>
          <DialogTitle>{card ? t.deck.editCardTitle : t.deck.addCardTitle}</DialogTitle>
          {card && (
            <DialogDescription>
              {card.needs_attention ? `${t.card.forgotten(card.lapses)}. ${t.card.reword}` : t.card[card.state]}
            </DialogDescription>
          )}
        </DialogHeader>
        <form
          id="card-form"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (canSave) save.mutate({ front: front.trim(), back: back.trim() })
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="front">{t.deck.front}</Label>
            <Textarea
              id="front"
              value={front}
              onChange={(event) => setFront(event.target.value)}
              placeholder={t.deck.frontPlaceholder}
              rows={3}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="back">{t.deck.back}</Label>
            <Textarea
              id="back"
              value={back}
              onChange={(event) => setBack(event.target.value)}
              placeholder={t.deck.backPlaceholder}
              rows={4}
            />
          </div>
        </form>
        <DialogFooter className="sm:items-center">
          {card && (
            <button
              type="button"
              className={cn(textButtonClass, 'justify-center text-destructive hover:text-destructive sm:mr-auto')}
              onClick={() => setDeleting(true)}
            >
              {t.delete}
            </button>
          )}
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button type="submit" form="card-form" disabled={!canSave}>
            {save.isPending ? t.saving : t.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
