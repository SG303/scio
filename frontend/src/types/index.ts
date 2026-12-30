export interface AIModel {
  id: number
  name: string
  openrouter_id: string
  description: string | null
  is_enabled: boolean
  created_at: string
  pricing?: {
    prompt: string
    completion: string
  }
  context_length?: number
}

export interface AppSettings {
  verification_model: string
  /** Global default AI model; null = not set */
  default_ai_model_id: number | null
}

export interface OpenRouterKeyStatus {
  configured: boolean
  /** "app" = saved in Scio, "environment" = OPENROUTER_API_KEY */
  source: 'app' | 'environment' | null
  key_hint: string | null
}

export interface ClaudeUsageWindow {
  /** 0..1 share of the window that is used up */
  utilization: number
  resets_at: string | null
}

export interface ClaudeUsage {
  five_hour: ClaudeUsageWindow | null
  seven_day: ClaudeUsageWindow | null
  checked_at: string
}

export interface ClaudeStatus {
  installed: boolean
  can_install: boolean
  version: string | null
  logged_in: boolean
  email: string | null
  subscription_type: string | null
  login_pending: boolean
  usage: ClaudeUsage | null
}

export interface ChatGPTStatus {
  logged_in: boolean
  email: string | null
  login_pending: boolean
}

export interface Document {
  id: number
  title: string
  doc_type: 'exam_objectives' | 'study_guide' | 'example_questions'
  content: string | null
  file_path: string | null
  file_name: string | null
  /** Set on chapters split from a book: the book's document ID. */
  parent_document_id: number | null
  /** PDF page range of a chapter (null for non-PDF chapters and books). */
  page_start: number | null
  page_end: number | null
  created_at: string
  updated_at: string
}

export interface ChapterProposal {
  /** outline = PDF bookmarks, headings = DOCX/Markdown, none = nothing found for free */
  method: 'outline' | 'headings' | 'ai' | 'none'
  /** "page" for PDFs (start = PDF page), otherwise opaque section numbers */
  unit: 'page' | 'section'
  unit_count: number
  /** AI detection works for PDFs only. */
  ai_available: boolean
  /** Rough prompt size of the AI detection. */
  ai_input_tokens: number | null
  chapters: { title: string; start: number }[]
}

export interface ChapterRange {
  title: string
  start: number
  end: number
}

export interface Choice {
  index: number
  text: string
}

export interface Question {
  id: number
  question_number: number
  question_text: string
  choices: Choice[]
  user_answer: number | null
  is_correct: boolean | null
  correct_answer: number | null
  explanation: string | null
}

export interface TestConfig {
  id: number
  title: string
  num_questions: number
  num_choices: number
  ai_model_id: number
  document_ids: number[]
  is_template: boolean
  custom_prompt: string | null
  /** null = language of the material */
  language: string | null
  subject_id: number | null
  /** Templates: tests still attached to this config (deleted with it) */
  test_count: number
  created_at: string
}

export interface Test {
  id: number
  config_id: number
  config_title: string | null
  subject_id: number | null
  /** Legacy test generated directly from a template config */
  from_template: boolean
  status: 'generated' | 'in_progress' | 'completed'
  started_at: string | null
  completed_at: string | null
  score: number | null
  total_questions: number
  /** Only counted in the list, for a test in progress */
  answered_questions: number
  correct_answers: number | null
  created_at: string
}

export interface TestDetail extends Test {
  questions: Question[]
}

export interface TestResult {
  test_id: number
  status: string
  score: number
  total_questions: number
  correct_answers: number
  questions: Question[]
}

export interface CreateTestConfig {
  title: string
  num_questions: number
  num_choices: number
  ai_model_id: number
  document_ids: number[]
  is_template?: boolean
  custom_prompt?: string | null
  language?: string | null
}

// P5.2: config + generated test in one call (never a template)
export interface CreateAndGenerateTestRequest {
  title: string
  num_questions: number
  num_choices: number
  ai_model_id: number
  document_ids: number[]
  lecture_ids?: number[]
  custom_prompt?: string | null
  language?: string | null
  subject_id?: number | null
  generate_num_questions?: number
}

export interface CreateDocument {
  title: string
  doc_type: string
  content?: string
}

// ============== Flashcard Types ==============

// Order of new cards in the study queue: oldest first, or shuffled once per day
export type NewCardOrder = 'created' | 'random'

export interface FlashcardDeck {
  id: number
  title: string
  description: string | null
  ai_model_id: number | null
  document_ids: number[] | null
  custom_prompt: string | null
  language: string | null
  new_cards_per_day: number
  new_card_order: NewCardOrder
  subject_id: number | null
  created_at: string
  updated_at: string
}

export interface FlashcardDeckWithStats extends FlashcardDeck {
  total_cards: number
  new_cards: number
  due_cards: number
  learning_cards: number
  review_cards: number
  due_reviews: number
  new_available: number
}

export interface Flashcard {
  id: number
  deck_id: number
  front: string
  back: string
  state: 'new' | 'learning' | 'review' | 'relearning'
  easiness_factor: number
  interval_days: number
  repetitions: number
  next_review_at: string | null
  source_type: string | null
  source_question_id: number | null
  created_at: string
  last_reviewed_at: string | null
  // Times forgotten after it was learned (review log); problem card flag
  lapses: number
  needs_attention: boolean
}

/** What one rating would do to a card (shown on the rating buttons). */
export interface IntervalPreview {
  state: string
  /** review: days until the next review; learning/relearning: the stored
   * target interval, not the wait */
  interval_days: number
  next_review_at: string
  /** learning/relearning: the wait in minutes; null for review */
  interval_minutes?: number | null
}

export type IntervalPreviews = Partial<Record<1 | 2 | 3 | 4, IntervalPreview>>

export interface FlashcardStudy {
  id: number
  front: string
  back: string
  state: string
  // Mixed sessions: which deck the card comes from
  deck_title?: string | null
  // Rating -> result; missing in study queues cached before this existed
  // and in practice rounds (they schedule nothing)
  interval_previews?: IntervalPreviews | null
  // Problem card ("needs attention"); missing in older cached queues
  lapses?: number
  needs_attention?: boolean
}

export interface StudySession {
  id: number
  deck_id: number | null
  deck_ids?: number[] | null
  started_at: string
  completed_at: string | null
  cards_reviewed: number
  cards_again: number
  cards_hard: number
  cards_good: number
  cards_easy: number
  total_time_ms: number
}

export interface ReviewResponse {
  card_id: number
  rating: number
  new_state: string
  next_review_at: string | null
  interval_days: number
  interval_previews?: IntervalPreviews | null
  // The rating was already stored (same client_review_id): nothing changed
  duplicate?: boolean
}

export interface DeckStats {
  total_cards: number
  new_cards: number
  learning_cards: number
  review_cards: number
  due_today: number
  due_reviews: number
  new_available: number
}

export interface GlobalFlashcardStats {
  total_decks: number
  total_cards: number
  due_today: number
  due_reviews: number
  new_available: number
}

// P4.2: streak and daily goal statistics
export interface StreakStats {
  current_streak: number
  longest_streak: number
  reviews_today: number
  daily_goal: number
  due_today: number
}

// AI explanation in the study view. material: explained with the deck's
// material ('used') or without it ('none' = deck has none, 'too_large' =
// does not fit into the verification model)
export type ExplanationMaterial = 'used' | 'too_large' | 'none'

export interface CardExplanation {
  explanation: string
  material: ExplanationMaterial
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface CardFollowUp {
  answer: string
  material: ExplanationMaterial
}

export interface StudyQueueResponse {
  deck_id: number | null
  total_cards: number
  cards: FlashcardStudy[]
}

// Practice rounds: read-only, they never change a card's schedule
export type PracticeFilter = 'all' | 'weak' | 'due_soon'

export interface PracticeCounts {
  all: number
  weak: number
  due_soon: number
  days: number
}

export interface PracticeResponse {
  deck_ids: number[]
  filter: PracticeFilter
  cards: FlashcardStudy[]
}

export interface CreateFlashcardDeck {
  title: string
  description?: string | null
  ai_model_id?: number | null
  document_ids?: number[] | null
  custom_prompt?: string | null
  language?: string | null
  new_cards_per_day?: number
  new_card_order?: NewCardOrder
  subject_id?: number | null
}

// P5.2: deck + generated cards in one call
export interface CreateAndGenerateDeckRequest extends CreateFlashcardDeck {
  num_cards: number
  topic?: string | null
  lecture_ids?: number[]
  /** Add the cards to this existing deck instead of creating a new one */
  deck_id?: number | null
}

export interface CreateAndGenerateDeckResponse {
  deck: FlashcardDeck
  cards_generated: number
}

// P6.1: result of a CSV import
export interface ImportCardsResult {
  cards_imported: number
  rows_skipped: number
}

// P6.3: analytics
export interface ReviewsPerDay {
  date: string
  reviews: number
}

export interface DeckAnswerTime {
  deck_id: number
  deck_title: string
  avg_time_ms: number | null
  review_count: number
}

export interface SubjectScorePoint {
  test_id: number
  date: string
  score: number
}

export interface SubjectScoreSeries {
  subject_id: number
  subject_title: string
  points: SubjectScorePoint[]
}

export interface FlashcardAnalytics {
  reviews_per_day: ReviewsPerDay[]
  state_distribution: { new: number; learning: number; review: number }
  avg_answer_time_ms: number | null
  per_deck: DeckAnswerTime[]
  subject_scores: SubjectScoreSeries[]
}

export interface CreateFlashcard {
  front: string
  back: string
}

export interface GenerateFlashcardsRequest {
  num_cards: number
  topic?: string
}

export interface GenerateFlashcardsResponse {
  deck_id: number
  cards_generated: number
  cards: Flashcard[]
}

export interface CreateFromTestRequest {
  deck_id?: number | null
  deck_title?: string | null
  wrong_only?: boolean
}

export interface CreateFromTestResponse {
  deck_id: number
  cards_created: number
  /** Cards skipped because the deck already has one for that source question */
  cards_skipped?: number
  cards: Flashcard[]
}

// ============== Subject Types ==============

export interface Subject {
  id: number
  title: string
  description: string | null
  ai_model_id: number | null
  /** Output language of generated material; null = language of the material */
  language: string | null
  document_ids: number[] | null
  created_at: string
  updated_at: string
}

export interface SubjectListItem extends Subject {
  ai_model_name: string | null
  document_count: number
  test_count: number
  deck_count: number
  total_tests_taken: number
  average_score: number | null
  total_cards: number
  mastered_cards: number
  due_cards: number
}

export interface TestConfigInSubject {
  id: number
  title: string
  num_questions: number
  num_choices: number
  tests_taken: number
  best_score: number | null
  last_score: number | null
  created_at: string
}

export interface FlashcardDeckInSubject {
  id: number
  title: string
  description: string | null
  total_cards: number
  new_cards: number
  learning_cards: number
  review_cards: number
  due_cards: number
  due_reviews: number
  new_available: number
  created_at: string
}

export interface SubjectDetail extends Subject {
  ai_model_name: string | null
  document_count: number
  total_tests_taken: number
  average_score: number | null
  total_cards: number
  mastered_cards: number
  test_configs: TestConfigInSubject[]
  flashcard_decks: FlashcardDeckInSubject[]
}

export interface CreateSubject {
  title: string
  description?: string | null
  ai_model_id?: number | null
  language?: string | null
  document_ids?: number[] | null
}

export interface UpdateSubject {
  title?: string
  description?: string | null
  ai_model_id?: number | null
  language?: string | null
  document_ids?: number[] | null
}

export interface AddQuestionsRequest {
  num_questions?: number
  ai_model_id?: number | null
  custom_prompt?: string | null
}

export interface AddCardsRequest {
  num_cards?: number
  ai_model_id?: number | null
  custom_prompt?: string | null
}

// Lecture notes (Markdown, written in the editor dock)
export interface LectureListItem {
  id: number
  subject_id: number
  title: string
  word_count: number
  formatted_at: string | null
  created_at: string
  updated_at: string
}

export interface Lecture {
  id: number
  subject_id: number
  title: string
  content: string
  /** Text before the last AI formatting (compare/restore). */
  original_content: string | null
  formatted_at: string | null
  created_at: string
  updated_at: string
}

/** Whether this browser is signed in (GET /api/auth/session). */
export interface SessionInfo {
  /** setup: there is no account yet */
  state: 'setup' | 'signed_out' | 'signed_in'
  /** Whether Scio can only be used after signing in */
  required: boolean
  username: string | null
  other_sessions: number
  /** For devices that have not chosen one; null: the browser decides */
  default_language: 'de' | 'en' | null
}

export interface BackupStatus {
  /** Newest first */
  backups: { file_name: string; size_bytes: number; created_at: string }[]
  /** Set while the latest attempt failed */
  last_failure: { failed_at: string; reason: string } | null
}

/** A key with which another program reads from Scio. */
export interface ApiKey {
  id: number
  name: string
  created_at: string
  last_used_at: string | null
}
