import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Info } from 'lucide-react'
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
      <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-xl">
        <DialogHeader className="text-left">
          <DialogTitle>Edit card</DialogTitle>
          <DialogDescription>Changes apply right away in this session.</DialogDescription>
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
            <Label htmlFor="study-card-front">Front</Label>
            <Textarea id="study-card-front" value={front} onChange={(e) => setFront(e.target.value)} rows={3} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="study-card-back">Back</Label>
            <Textarea id="study-card-back" value={back} onChange={(e) => setBack(e.target.value)} rows={4} />
          </div>
          <p className="flex gap-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            Saving removes the stored AI explanation for this card.
          </p>
          {save.isError && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive" role="alert">
              Card not saved: {explanationErrorMessage(save.error)}
            </p>
          )}
        </form>
        <DialogFooter className="flex-row justify-end gap-2 sm:space-x-0">
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" form="edit-study-card" disabled={!canSave}>
            {save.isPending ? 'Saving…' : 'Save card'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
