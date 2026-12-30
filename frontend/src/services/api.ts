import type {
  AIModel,
  ApiKey,
  BackupStatus,
  CardExplanation,
  CardFollowUp,
  ChatMessage,
  ChapterProposal,
  ChapterRange,
  Document,
  Test,
  TestDetail,
  TestConfig,
  TestResult,
  CreateTestConfig,
  CreateDocument,
  FlashcardDeck,
  FlashcardDeckWithStats,
  Flashcard,
  StudySession,
  ReviewResponse,
  GlobalFlashcardStats,
  StreakStats,
  DeckStats,
  StudyQueueResponse,
  PracticeCounts,
  PracticeFilter,
  PracticeResponse,
  CreateFlashcardDeck,
  CreateFlashcard,
  GenerateFlashcardsRequest,
  GenerateFlashcardsResponse,
  CreateFromTestRequest,
  CreateFromTestResponse,
  Subject,
  SubjectListItem,
  SubjectDetail,
  CreateSubject,
  UpdateSubject,
  AddQuestionsRequest,
  AddCardsRequest,
  CreateAndGenerateTestRequest,
  CreateAndGenerateDeckRequest,
  CreateAndGenerateDeckResponse,
  ImportCardsResult,
  FlashcardAnalytics,
  AppSettings,
  OpenRouterKeyStatus,
  ClaudeStatus,
  ChatGPTStatus,
  Lecture,
  LectureListItem,
  SessionInfo
} from '@/types'
import { errorText, t } from '@/lib/i18n'
import { forgetSession, gate, rememberSession } from '@/lib/session'

const API_BASE = '/api'

/**
 * Error with the HTTP status attached, so callers can distinguish permanent
 * failures (e.g. 404 for a deleted card) from message matching.
 */
export class ApiError extends Error {
  status: number
  /** Stable name of the error, if the server gives one */
  code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** The sign-in expired and the server did nothing with the request. */
export function isSignedOut(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'not_signed_in'
}

/**
 * Build a readable error message from a FastAPI `detail` payload, which can be
 * a string or — for request-validation errors (422) — an array of
 * `{loc, msg, type}` objects. The first `loc` element is always "body" (or
 * "path"/"query") and is dropped so the message names the offending field.
 */
export function formatErrorDetail(detail: unknown): string {
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (item && typeof item === 'object') {
          const loc = Array.isArray(item.loc) ? item.loc.slice(1) : []
          const field = loc.length > 0 ? `${loc.join('.')}: ` : ''
          const msg = typeof item.msg === 'string' ? item.msg : JSON.stringify(item)
          return `${field}${msg}`
        }
        return String(item)
      })
      .join('; ')
  }
  if (detail && typeof detail === 'object') {
    return JSON.stringify(detail)
  }
  return typeof detail === 'string' ? detail : ''
}

/** After this many refusals in a row something is wrong that signing in does not solve. */
const MAX_REFUSALS = 5

interface RequestOptions extends RequestInit {
  /**
   * What to do when the sign-in has expired (see lib/sessionGate.ts): `wait`
   * for the user to sign in and send it again, or `fail` at once. Default:
   * reading fails, everything else waits.
   */
  signedOut?: 'wait' | 'fail'
}

/** The only place that talks to the server. Throws an ApiError unless it says ok. */
async function request(endpoint: string, options: RequestOptions = {}, failure = t.requestFailed): Promise<Response> {
  const { signedOut = options.method ? 'wait' : 'fail', ...init } = options
  for (let refusals = 1; ; refusals++) {
    const response = await fetch(`${API_BASE}${endpoint}`, {
      ...init,
      // Tells the server that this version keeps a rating it refuses with 401
      headers: { 'X-Scio-Client': __APP_VERSION__, ...init.headers },
    })
    if (response.ok) return response

    const error = await response.json().catch(() => ({ detail: failure }))
    if (error?.code !== 'not_signed_in') {
      const message = formatErrorDetail(error?.detail) || failure
      throw new ApiError(errorText(message, error?.code, error?.params), response.status, error?.code)
    }
    if (refusals < MAX_REFUSALS) {
      if (await gate.check()) continue
      if (signedOut === 'wait' && (await gate.waitForSignIn())) continue
    }
    gate.noticed()
    throw new ApiError(t.notDoneSignedOut, response.status, error.code)
  }
}

async function fetchApi<T>(endpoint: string, options?: RequestOptions): Promise<T> {
  const response = await request(endpoint, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options?.headers },
  })
  return response.json()
}

/** Signing in and the account. Never waits for a sign-in itself. */
const authRequest = async (endpoint: string, method: string, data?: unknown): Promise<SessionInfo> => {
  const info = await fetchApi<SessionInfo>(`/auth${endpoint}`, {
    method,
    signedOut: 'fail',
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  rememberSession(info)
  return info
}

export const authApi = {
  setUp: async (data: { code: string; username: string; password: string }) => {
    const info = await authRequest('/setup', 'POST', data)
    gate.signedIn()
    return info
  },

  signIn: async (data: { username: string; password: string }) => {
    const info = await authRequest('/login', 'POST', data)
    gate.signedIn()
    return info
  },

  signOut: async () => {
    await request('/auth/logout', { method: 'POST', signedOut: 'fail' })
    forgetSession(await fetchApi<SessionInfo>('/auth/session'))
  },

  changePassword: (data: { current: string; password: string }) =>
    authRequest('/password', 'POST', data),

  signOutOthers: () => authRequest('/sessions/others', 'DELETE'),
}

/** Keys of other programs. The key itself is only in the answer to `create`. */
export const apiKeysApi = {
  list: () => fetchApi<ApiKey[]>('/auth/keys'),

  create: (name: string) =>
    fetchApi<ApiKey & { key: string }>('/auth/keys', { method: 'POST', body: JSON.stringify({ name }) }),

  revoke: (id: number) => request(`/auth/keys/${id}`, { method: 'DELETE' }),
}

// P6.2: generation progress tracking
export interface GenerationProgress {
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  stage?: string
  batch?: number
  batches_total?: number
  done?: number
  total?: number
  message?: string
}

export const generationApi = {
  getProgress: (token: string) =>
    fetchApi<GenerationProgress>(`/generation/progress/${token}`),

  cancel: (token: string) =>
    fetchApi<{ status: 'cancellation_requested' }>(`/generation/progress/${token}/cancel`, {
      method: 'POST',
    }),
}

// AI Models
export const settingsApi = {
  get: () => fetchApi<AppSettings>('/settings'),

  update: (data: Partial<AppSettings>) =>
    fetchApi<AppSettings>('/settings', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  backups: () => fetchApi<BackupStatus>('/settings/backups'),

  backUp: () => fetchApi<unknown>('/settings/backups', { method: 'POST' }),
}

export const providersApi = {
  openRouterStatus: () => fetchApi<OpenRouterKeyStatus>('/providers/openrouter'),

  saveOpenRouterKey: (apiKey: string) =>
    fetchApi<OpenRouterKeyStatus>('/providers/openrouter', {
      method: 'PUT',
      body: JSON.stringify({ api_key: apiKey }),
    }),

  removeOpenRouterKey: () =>
    fetchApi<OpenRouterKeyStatus>('/providers/openrouter', { method: 'DELETE' }),

  claudeStatus: () => fetchApi<ClaudeStatus>('/providers/claude'),

  installClaude: () =>
    fetchApi<ClaudeStatus>('/providers/claude/install', { method: 'POST' }),

  startClaudeLogin: () =>
    fetchApi<{ url: string }>('/providers/claude/login', { method: 'POST' }),

  completeClaudeLogin: (code: string) =>
    fetchApi<ClaudeStatus>('/providers/claude/login/complete', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  cancelClaudeLogin: () =>
    fetchApi<ClaudeStatus>('/providers/claude/login/cancel', { method: 'POST' }),

  refreshClaudeUsage: () =>
    fetchApi<ClaudeStatus>('/providers/claude/usage/refresh', { method: 'POST' }),

  logoutClaude: () =>
    fetchApi<ClaudeStatus>('/providers/claude/logout', { method: 'POST' }),

  chatgptStatus: () => fetchApi<ChatGPTStatus>('/providers/chatgpt'),

  startChatGPTLogin: () =>
    fetchApi<{ url: string }>('/providers/chatgpt/login', { method: 'POST' }),

  completeChatGPTLogin: (callbackUrl: string) =>
    fetchApi<ChatGPTStatus>('/providers/chatgpt/login/complete', {
      method: 'POST',
      body: JSON.stringify({ callback_url: callbackUrl }),
    }),

  cancelChatGPTLogin: () =>
    fetchApi<ChatGPTStatus>('/providers/chatgpt/login/cancel', { method: 'POST' }),

  logoutChatGPT: () =>
    fetchApi<ChatGPTStatus>('/providers/chatgpt/logout', { method: 'POST' }),
}

export const modelsApi = {
  list: (enabledOnly = false) =>
    fetchApi<AIModel[]>(`/models${enabledOnly ? '?enabled_only=true' : ''}`),
  
  get: (id: number) =>
    fetchApi<AIModel>(`/models/${id}`),
  
  create: (data: Partial<AIModel>) =>
    fetchApi<AIModel>('/models', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  
  update: (id: number, data: Partial<AIModel>) =>
    fetchApi<AIModel>(`/models/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  
  delete: (id: number) =>
    fetchApi<void>(`/models/${id}`, { method: 'DELETE' }),
}

// Documents
export const documentsApi = {
  list: () =>
    fetchApi<Document[]>('/documents'),
  
  get: (id: number) =>
    fetchApi<Document>(`/documents/${id}`),
  
  create: (data: CreateDocument) =>
    fetchApi<Document>('/documents', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  
  upload: async (title: string, docType: string, file: File) => {
    const formData = new FormData()
    formData.append('title', title)
    formData.append('doc_type', docType)
    formData.append('file', file)

    const response = await request('/documents/upload', { method: 'POST', body: formData })
    return response.json() as Promise<Document>
  },
  
  update: (id: number, data: Partial<Document>) =>
    fetchApi<Document>(`/documents/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  
  delete: (id: number) =>
    fetchApi<void>(`/documents/${id}`, { method: 'DELETE' }),

  /** Propose chapters; without a model only the free detection runs. */
  detectChapters: (id: number, aiModelId: number | null = null) =>
    fetchApi<ChapterProposal>(`/documents/${id}/chapters/detect`, {
      method: 'POST',
      body: JSON.stringify({ ai_model_id: aiModelId }),
    }),

  splitIntoChapters: (id: number, chapters: ChapterRange[]) =>
    fetchApi<Document[]>(`/documents/${id}/chapters`, {
      method: 'POST',
      body: JSON.stringify({ chapters }),
    }),
}

// Tests
export const testsApi = {
  list: () =>
    fetchApi<Test[]>('/tests'),
  
  get: (id: number) =>
    fetchApi<TestDetail>(`/tests/${id}`),
  
  createConfig: (data: CreateTestConfig) =>
    fetchApi<TestConfig>('/tests/configs', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  
  listConfigs: () =>
    fetchApi<TestConfig[]>('/tests/configs'),

  // Assign (number) or unassign (null) the subject of a test config
  setConfigSubject: (configId: number, subjectId: number | null) =>
    fetchApi<TestConfig>(`/tests/configs/${configId}`, {
      method: 'PATCH',
      body: JSON.stringify({ subject_id: subjectId }),
    }),

  // Deletes a (non-template) config with all of its tests
  deleteConfig: (configId: number) =>
    fetchApi<void>(`/tests/configs/${configId}`, { method: 'DELETE' }),
  
  // P5.1: score history for the template sparkline
  getConfigScores: (configId: number, limit = 20) =>
    fetchApi<number[]>(`/tests/configs/${configId}/scores?limit=${limit}`),

  // P6.2: combined create + generate with progress token
  createAndGenerate: (
    data: CreateAndGenerateTestRequest,
    progressToken?: string,
    signal?: AbortSignal,
  ) =>
    fetchApi<Test>(`/tests/create-and-generate${progressToken ? `?progress_token=${progressToken}` : ''}`, {
      method: 'POST',
      body: JSON.stringify(data),
      signal,
    }),
  
  start: (testId: number) =>
    fetchApi<Test>(`/tests/${testId}/start`, { method: 'POST' }),
  
  submitAnswer: (testId: number, questionId: number, answer: number) =>
    fetchApi<{ message: string; is_correct: boolean }>(`/tests/${testId}/answer`, {
      method: 'POST',
      body: JSON.stringify({ question_id: questionId, answer }),
    }),
  
  submit: (testId: number) =>
    fetchApi<TestResult>(`/tests/${testId}/submit`, { method: 'POST' }),
  
  verifyQuestion: (testId: number, questionId: number) =>
    fetchApi<{
      status: 'likely_ok' | 'potential_issue'
      confidence: 'high' | 'medium' | 'low'
      analysis: string
    }>(`/tests/${testId}/questions/${questionId}/verify`, { method: 'POST' }),

  delete: (testId: number) =>
    fetchApi<void>(`/tests/${testId}`, { method: 'DELETE' }),
  
  // Templates
  listTemplates: () =>
    fetchApi<TestConfig[]>('/tests/templates'),
  
  getTemplate: (id: number) =>
    fetchApi<TestConfig>(`/tests/templates/${id}`),
  
  createTemplate: (data: CreateTestConfig) =>
    fetchApi<TestConfig>('/tests/configs', {
      method: 'POST',
      body: JSON.stringify({ ...data, is_template: true }),
    }),
  
  updateTemplate: (id: number, data: CreateTestConfig) =>
    fetchApi<TestConfig>(`/tests/templates/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ ...data, is_template: true }),
    }),
  
  deleteTemplate: (id: number) =>
    fetchApi<void>(`/tests/templates/${id}`, { method: 'DELETE' }),
}

// Flashcards
type IncompleteSessionInfo = {
  has_incomplete_session: boolean
  session_id?: number
  cards_studied_count?: number
  started_at?: string
}

const deckIdsQuery = (deckIds: number[]) => deckIds.map((id) => `deck_ids=${id}`).join('&')

export const flashcardsApi = {
  // Decks
  listDecks: () =>
    fetchApi<FlashcardDeckWithStats[]>('/flashcards/decks'),
  
  getDeck: (deckId: number) =>
    fetchApi<FlashcardDeckWithStats>(`/flashcards/decks/${deckId}`),
  
  createDeck: (data: CreateFlashcardDeck) =>
    fetchApi<FlashcardDeck>('/flashcards/decks', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  
  updateDeck: (deckId: number, data: Partial<CreateFlashcardDeck>) =>
    fetchApi<FlashcardDeck>(`/flashcards/decks/${deckId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  
  deleteDeck: (deckId: number) =>
    fetchApi<void>(`/flashcards/decks/${deckId}`, { method: 'DELETE' }),
  
  // Card generation
  // P5.2: deck + cards in one call — failed generation leaves no deck behind
  createAndGenerateDeck: (data: CreateAndGenerateDeckRequest) =>
    fetchApi<CreateAndGenerateDeckResponse>('/flashcards/create-and-generate', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // P6.1: export a deck as Anki .apkg or CSV — triggers a browser download
  exportDeck: async (deckId: number, format: 'apkg' | 'csv', deckTitle: string) => {
    const response = await request(
      `/flashcards/decks/${deckId}/export?format=${format}`,
      { method: 'POST' },
    )
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${deckTitle.replace(/[^\w\-. ]/g, '_') || 'deck'}.${format}`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  },

  // P6.1: import cards from a CSV file (columns: front,back,state)
  importCards: async (deckId: number, file: File): Promise<ImportCardsResult> => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await request(
      `/flashcards/decks/${deckId}/import`,
      { method: 'POST', body: formData },
    )
    return response.json()
  },

  generateCards: (deckId: number, data: GenerateFlashcardsRequest) =>
    fetchApi<GenerateFlashcardsResponse>(`/flashcards/decks/${deckId}/generate`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  
  // Cards
  listCards: (deckId: number) =>
    fetchApi<Flashcard[]>(`/flashcards/decks/${deckId}/cards`),
  
  createCard: (deckId: number, data: CreateFlashcard) =>
    fetchApi<Flashcard>(`/flashcards/decks/${deckId}/cards`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  
  updateCard: (cardId: number, data: Partial<CreateFlashcard>) =>
    fetchApi<Flashcard>(`/flashcards/cards/${cardId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  
  deleteCard: (cardId: number) =>
    fetchApi<void>(`/flashcards/cards/${cardId}`, { method: 'DELETE' }),

  // AI explanation in the study view (stored per card; regenerate replaces it)
  explainCard: (cardId: number, regenerate = false) =>
    fetchApi<CardExplanation>(`/flashcards/cards/${cardId}/explanation`, {
      method: 'POST',
      body: JSON.stringify({ regenerate }),
    }),

  // Follow-up question about a card; the chat itself is not stored
  askAboutCard: (cardId: number, messages: ChatMessage[]) =>
    fetchApi<CardFollowUp>(`/flashcards/cards/${cardId}/explanation/ask`, {
      method: 'POST',
      body: JSON.stringify({ messages }),
    }),
  
  // Study
  getStudyQueue: (deckId: number, sessionId?: number) =>
    fetchApi<StudyQueueResponse>(
      sessionId
        ? `/flashcards/decks/${deckId}/study?session_id=${sessionId}`
        : `/flashcards/decks/${deckId}/study`
    ),
  
  submitReview: (
    cardId: number,
    rating: number,
    timeTakenMs?: number,
    sessionId?: number,
    // clientReviewId makes retries and replays idempotent; reviewedAt (ISO)
    // dates an offline rating back to when it was given
    extra: { clientReviewId?: string; reviewedAt?: string; signal?: AbortSignal } = {},
  ) =>
    fetchApi<ReviewResponse>(
      sessionId
        ? `/flashcards/cards/${cardId}/review?session_id=${sessionId}`
        : `/flashcards/cards/${cardId}/review`,
      {
        method: 'POST',
        // The rating is safe on this device, so studying never waits
        signedOut: 'fail',
        body: JSON.stringify({
          rating,
          time_taken_ms: timeTakenMs,
          client_review_id: extra.clientReviewId,
          reviewed_at: extra.reviewedAt,
        }),
        signal: extra.signal,
      }
    ),
  
  getIncompleteSession: (deckId: number) =>
    // Waits: the answer decides how to study
    fetchApi<IncompleteSessionInfo>(`/flashcards/decks/${deckId}/incomplete-session`, { signedOut: 'wait' }),

  // Mixed study session across several decks
  getMixedStudyQueue: (deckIds: number[], sessionId?: number) =>
    fetchApi<StudyQueueResponse>(
      `/flashcards/study?${deckIdsQuery(deckIds)}${sessionId ? `&session_id=${sessionId}` : ''}`
    ),

  getMixedIncompleteSession: (deckIds: number[]) =>
    fetchApi<IncompleteSessionInfo>(`/flashcards/incomplete-session?${deckIdsQuery(deckIds)}`, {
      signedOut: 'wait',
    }),

  // Practice (read-only): one or more decks, never changes the schedule
  getPracticeCounts: (deckIds: number[]) =>
    fetchApi<PracticeCounts>(`/flashcards/practice/counts?${deckIdsQuery(deckIds)}`),

  getPracticeCards: (deckIds: number[], filter: PracticeFilter) =>
    fetchApi<PracticeResponse>(`/flashcards/practice?${deckIdsQuery(deckIds)}&filter=${filter}`),
  
  // Sessions
  startSession: (deckId?: number, deckIds?: number[]) =>
    fetchApi<StudySession>('/flashcards/sessions', {
      method: 'POST',
      body: JSON.stringify({ deck_id: deckId, deck_ids: deckIds }),
    }),
  
  completeSession: (sessionId: number, totalTimeMs: number, signal?: AbortSignal) =>
    fetchApi<StudySession>(`/flashcards/sessions/${sessionId}/complete`, {
      method: 'POST',
      signedOut: 'fail', // can be resumed later that day
      body: JSON.stringify({ total_time_ms: totalTimeMs }),
      signal,
    }),
  
  getSession: (sessionId: number) =>
    fetchApi<StudySession>(`/flashcards/sessions/${sessionId}`),
  
  // Stats
  // P6.3: aggregated analytics for the stats page
  getAnalytics: () => fetchApi<FlashcardAnalytics>('/flashcards/analytics'),

  getGlobalStats: () =>
    fetchApi<GlobalFlashcardStats>('/flashcards/stats'),

  // P4.2: streak and daily goal
  getStreak: () =>
    fetchApi<StreakStats>('/flashcards/streak'),
  
  getDeckStats: (deckId: number) =>
    fetchApi<DeckStats>(`/flashcards/decks/${deckId}/stats`),
  
  // Test integration
  createFromTest: (testId: number, data: CreateFromTestRequest) =>
    fetchApi<CreateFromTestResponse>(`/flashcards/from-test/${testId}`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
}

// Subjects
export const subjectsApi = {
  // CRUD
  list: () =>
    fetchApi<SubjectListItem[]>('/subjects'),
  
  get: (id: number) =>
    fetchApi<SubjectDetail>(`/subjects/${id}`),
  
  create: (data: CreateSubject) =>
    fetchApi<Subject>('/subjects', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  
  update: (id: number, data: UpdateSubject) =>
    fetchApi<Subject>(`/subjects/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  
  delete: (id: number, cascade = false) =>
    fetchApi<void>(`/subjects/${id}?cascade=${cascade}`, { method: 'DELETE' }),
  
  // Add to existing
  addQuestions: (subjectId: number, configId: number, data: AddQuestionsRequest) =>
    fetchApi<Test>(`/subjects/${subjectId}/test-configs/${configId}/add-questions`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  
  addCards: (subjectId: number, deckId: number, data: AddCardsRequest) =>
    fetchApi<GenerateFlashcardsResponse>(`/subjects/${subjectId}/decks/${deckId}/add-cards`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
}

// Lecture notes
export const lecturesApi = {
  list: (subjectId: number) =>
    fetchApi<LectureListItem[]>(`/subjects/${subjectId}/lectures`),

  create: (subjectId: number, title: string) =>
    fetchApi<Lecture>(`/subjects/${subjectId}/lectures`, {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),

  get: (id: number) =>
    fetchApi<Lecture>(`/lectures/${id}`),

  /** `autosave`: the text is safe on this device, so typing is not interrupted. */
  update: (id: number, data: { title?: string; content?: string }, { autosave = false } = {}) =>
    fetchApi<Lecture>(`/lectures/${id}`, {
      method: 'PATCH',
      signedOut: autosave ? 'fail' : 'wait',
      body: JSON.stringify(data),
    }),

  delete: (id: number) =>
    fetchApi<{ message: string }>(`/lectures/${id}`, { method: 'DELETE' }),

  /** Finish: AI fixes spelling and formats; the previous text is kept. */
  /** Without a model id the server uses the subject's, then the global default. */
  format: (id: number, aiModelId?: number) =>
    fetchApi<Lecture>(`/lectures/${id}/format`, {
      method: 'POST',
      body: JSON.stringify({ ai_model_id: aiModelId ?? null }),
    }),

  /** Stores a pasted/dropped image and returns the URL the Markdown links to. */
  uploadImage: async (id: number, file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await request(
      `/lectures/${id}/images`,
      { method: 'POST', body: formData },
    )
    return (await response.json() as { url: string }).url
  },
}
