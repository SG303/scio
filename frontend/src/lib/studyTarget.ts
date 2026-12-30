import { flashcardsApi } from '@/services/api'

/**
 * What a study session studies: one deck (`/flashcards/:deckId/study`) or
 * several decks mixed (`/flashcards/study?decks=1,2`).
 */
export type StudyTarget =
  | { kind: 'deck'; deckId: number }
  | { kind: 'mixed'; deckIds: number[] }

/** Reads the target from the route; null if the URL names no valid target. */
export function parseStudyTarget(
  deckIdParam: string | undefined,
  decksParam: string | null,
): StudyTarget | null {
  if (deckIdParam !== undefined) {
    const deckId = Number(deckIdParam)
    return Number.isInteger(deckId) && deckId > 0 ? { kind: 'deck', deckId } : null
  }
  const ids = (decksParam ?? '')
    .split(',')
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0)
  const deckIds = [...new Set(ids)].sort((a, b) => a - b)
  return deckIds.length >= 2 ? { kind: 'mixed', deckIds } : null
}

/** Limit of the server for one mixed session. */
export const MAX_MIXED_DECKS = 50

/** One deck, or several mixed; null without any. */
export function studyTargetOf(deckIds: number[]): StudyTarget | null {
  if (deckIds.length === 0) return null
  return deckIds.length === 1
    ? { kind: 'deck', deckId: deckIds[0] }
    : { kind: 'mixed', deckIds: [...deckIds].sort((a, b) => a - b) }
}

/** Stable key for query keys and the offline queue cache. */
export function studyTargetKey(target: StudyTarget): string {
  return target.kind === 'deck' ? String(target.deckId) : `mixed:${target.deckIds.join(',')}`
}

export function mixedStudyPath(deckIds: number[]): string {
  return `/flashcards/study?decks=${[...deckIds].sort((a, b) => a - b).join(',')}`
}

export function studyTargetPath(target: StudyTarget): string {
  return target.kind === 'deck' ? `/flashcards/${target.deckId}/study` : mixedStudyPath(target.deckIds)
}

export const studyTargetApi = {
  incompleteSession: (target: StudyTarget) =>
    target.kind === 'deck'
      ? flashcardsApi.getIncompleteSession(target.deckId)
      : flashcardsApi.getMixedIncompleteSession(target.deckIds),
  startSession: (target: StudyTarget) =>
    target.kind === 'deck'
      ? flashcardsApi.startSession(target.deckId)
      : flashcardsApi.startSession(undefined, target.deckIds),
  studyQueue: (target: StudyTarget, sessionId?: number) =>
    target.kind === 'deck'
      ? flashcardsApi.getStudyQueue(target.deckId, sessionId)
      : flashcardsApi.getMixedStudyQueue(target.deckIds, sessionId),
}
