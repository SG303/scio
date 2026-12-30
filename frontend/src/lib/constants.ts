/**
 * Shared constants for the Scio application
 */

// P3.2: single source of truth for all TanStack Query cache keys.
// useQuery calls and invalidateQueries must never drift apart —
// always reference these instead of inline array literals.
type QueryId = string | number | undefined
export const queryKeys = {
  documents: ['documents'] as const,
  chapterProposal: (documentId: QueryId) => ['chapter-proposal', String(documentId ?? '')] as const,
  models: ['models'] as const,
  modelsAll: ['models', true] as const,
  apiKeys: ['apiKeys'] as const,
  settings: ['settings'] as const,
  backups: ['backups'] as const,
  openRouterStatus: ['providers', 'openrouter'] as const,
  claudeStatus: ['providers', 'claude'] as const,
  chatgptStatus: ['providers', 'chatgpt'] as const,
  subjects: ['subjects'] as const,
  subject: (id: QueryId) => ['subject', String(id ?? '')] as const,
  lectures: (subjectId: QueryId) => ['lectures', String(subjectId ?? '')] as const,
  lecture: (id: QueryId) => ['lecture', String(id ?? '')] as const,
  templates: ['templates'] as const,
  tests: ['tests'] as const,
  test: (id: QueryId) => ['test', String(id ?? '')] as const,
  flashcardDecks: ['flashcard-decks'] as const,
  flashcardDeck: (id: QueryId) => ['flashcard-deck', String(id ?? '')] as const,
  flashcardCards: (id: QueryId) => ['flashcard-cards', String(id ?? '')] as const,
  flashcardStats: ['flashcard-stats'] as const,
  streak: ['streak'] as const,
  analytics: ['analytics'] as const,
  incompleteSession: (deckId: QueryId) => ['incomplete-session', String(deckId ?? '')] as const,
  studyQueue: (deckId: QueryId, sessionId: number | null) =>
    ['study-queue', String(deckId ?? ''), sessionId] as const,
  // Practice: key = sorted deck ids joined with commas
  practiceCounts: (decksKey: string) => ['practice-counts', decksKey] as const,
  practiceCards: (decksKey: string, filter: string) => ['practice-cards', decksKey, filter] as const,
}

// Models served through the Claude subscription (Claude Code CLI) carry
// this prefix in their model ID — same constant as backend claude_cli.py.
export const CLAUDE_SUBSCRIPTION_PREFIX = 'claude-subscription/'
// Models served through the ChatGPT subscription (Sign in with ChatGPT) —
// same constant as backend chatgpt_plan.py.
export const CHATGPT_SUBSCRIPTION_PREFIX = 'chatgpt-subscription/'

// Test configuration options
export const QUESTION_COUNT_OPTIONS = [5, 10, 15, 20, 25, 30, 40, 50, 60] as const
export const CHOICES_COUNT_OPTIONS = [3, 4, 5, 6] as const

// Default values for test configuration
export const DEFAULT_NUM_QUESTIONS = 10
export const DEFAULT_NUM_CHOICES = 4


// Output language of generated cards and questions ("" = language of the material)
export const LANGUAGE_PRESETS = ['German', 'English', 'French', 'Italian', 'Spanish'] as const
export const LANGUAGE_MAX_LENGTH = 50

// A session's index refers to its initial queue, not a newly filtered queue.
// gcTime 0: the queue is dropped when the study page closes, so resuming a
// session later loads the cards that are still open instead of the old list.
export const studyQueueQueryOptions = {
  staleTime: Infinity,
  gcTime: 0,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  // Also asked without a connection: only a failed request leads to the list
  // on this device, a paused one would wait forever
  networkMode: 'always',
} as const

// Whether a session can be resumed must come from the server on every visit:
// a cached answer offered a session that had been completed in the meantime.
export const incompleteSessionQueryOptions = {
  staleTime: 0,
  gcTime: 0,
  networkMode: 'always',
} as const
