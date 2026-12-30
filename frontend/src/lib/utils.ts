import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"
import type { AIModel } from "@/types"
import { locale, t } from "@/lib/i18n"
import { CHATGPT_SUBSCRIPTION_PREFIX, CLAUDE_SUBSCRIPTION_PREFIX } from "@/lib/constants"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Plan a subscription model runs on ("Claude" or "ChatGPT"); null for pay-per-use models. */
export function subscriptionPlan(modelId: string | undefined): string | null {
  if (modelId?.startsWith(CLAUDE_SUBSCRIPTION_PREFIX)) return 'Claude'
  if (modelId?.startsWith(CHATGPT_SUBSCRIPTION_PREFIX)) return 'ChatGPT'
  return null
}

// The API emits UTC datetimes without a timezone designator
// ("2026-10-20T20:12:21.484349"), which new Date() would read as local time.
// Datetimes without "Z" or an offset are therefore parsed as UTC.
export function parseApiDate(date: string | Date): Date {
  if (date instanceof Date) return new Date(date.getTime())
  const hasTime = /T\d{2}:\d{2}/.test(date)
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(date)
  return new Date(hasTime && !hasZone ? `${date}Z` : date)
}

/** "9 Feb 2026", in German "09.02.2026" */
export function formatDay(date: string | Date): string {
  return parseApiDate(date).toLocaleDateString(locale(), { dateStyle: 'medium' })
}

/** "14:05" */
export function formatTime(date: string | Date): string {
  return parseApiDate(date).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
}

/** With the time only today: "today at 14:05", otherwise the day. */
export function formatWhen(date: string | Date): string {
  const isToday = parseApiDate(date).toDateString() === new Date().toDateString()
  return isToday ? t.todayAt(formatTime(date)) : formatDay(date)
}

// Three score bands mapped to the semantic tokens, so scores read the same
// in light and dark mode: >= 80 success, >= 60 warning, below destructive.
export type ScoreTone = 'success' | 'warning' | 'destructive'

export function getScoreTone(score: number): ScoreTone {
  if (score >= 80) return 'success'
  if (score >= 60) return 'warning'
  return 'destructive'
}

const scoreTextClass: Record<ScoreTone, string> = {
  success: 'text-success',
  warning: 'text-warning',
  destructive: 'text-destructive',
}

const scoreBgClass: Record<ScoreTone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  destructive: 'bg-destructive',
}

export function getScoreColor(score: number): string {
  return scoreTextClass[getScoreTone(score)]
}

export function getScoreBgColor(score: number): string {
  return scoreBgClass[getScoreTone(score)]
}

export function estimateTokens(text: string): number {
  // Rough estimate: 1 token ~= 4 characters for English text
  return Math.ceil(text.length / 4)
}

/**
 * Calculate the estimated tokens for a test generation request.
 * 
 * The backend uses a tiered generation strategy for token efficiency:
 * 1. Single call for all questions (≤60 questions) - most efficient
 * 2. Medium batches (25 questions) - fallback
 * 3. Small batches (10 questions) - final fallback
 * 
 * This estimation assumes the most likely path (single call or minimal batches).
 */
export function calculateTestGenerationTokens(
  documentContents: string[],
  numQuestions: number,
  hasCustomPrompt: boolean = false
): { inputTokens: number; outputTokens: number; numBatches: number } {
  // Tiered batch sizes matching backend strategy
  // Single call for ≤60 questions, medium batches (25) for more
  const SINGLE_CALL_THRESHOLD = 60
  const MEDIUM_BATCH_SIZE = 25
  
  // Calculate number of batches based on tiered strategy
  let numBatches: number
  if (numQuestions <= SINGLE_CALL_THRESHOLD) {
    numBatches = 1  // Single call - most efficient
  } else {
    numBatches = Math.ceil(numQuestions / MEDIUM_BATCH_SIZE)
  }
  
  // Base prompt tokens (system message + prompt template)
  // System message: ~25 tokens
  // Prompt template without docs: ~450 tokens
  // Prompt template with docs: ~350 tokens (less instructions, more context)
  // Custom prompt adds: ~50-100 tokens overhead
  const hasDocs = documentContents.length > 0 && documentContents.some(c => c && c.length > 0)
  const systemTokens = 25
  const basePromptTokens = hasDocs ? 350 : 450
  const customPromptOverhead = hasCustomPrompt ? 75 : 0
  
  // Calculate document tokens
  let documentTokens = 0
  documentContents.forEach(content => {
    if (content) {
      documentTokens += estimateTokens(content)
      // Add ~20 tokens per document for header formatting (### Title (type))
      documentTokens += 20
    }
  })
  
  // Per-batch input tokens = system + base prompt + documents
  const perBatchInputTokens = systemTokens + basePromptTokens + customPromptOverhead + documentTokens
  
  // Total input tokens = per-batch * number of batches
  // With tiered strategy, this is much more efficient than before
  const totalInputTokens = perBatchInputTokens * numBatches
  
  // Output tokens: ~120 tokens per question
  // (question text ~40, choices ~40, correct_answer ~1, explanation ~40)
  const outputTokensPerQuestion = 120
  const totalOutputTokens = numQuestions * outputTokensPerQuestion
  
  return {
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    numBatches
  }
}

/**
 * Token estimate for a flashcard generation, mirroring the backend
 * (flashcard_generator.py): up to 30 cards in one call, larger requests in
 * batches of 25 that each resend the prompt and documents. ~500 prompt
 * tokens per call, ~100 output tokens per card.
 */
export function calculateFlashcardGenerationTokens(
  documentContents: string[],
  numCards: number
): { inputTokens: number; outputTokens: number; numBatches: number } {
  const numBatches = numCards <= 30 ? 1 : Math.ceil(numCards / 25)
  const documentTokens = documentContents.reduce(
    (acc, content) => acc + (content ? estimateTokens(content) : 0),
    0
  )
  return {
    inputTokens: (documentTokens + 500) * numBatches,
    outputTokens: numCards * 100,
    numBatches,
  }
}

/**
 * Format price per token to price per 1M tokens for display
 * OpenRouter returns pricing per token (e.g., "0.000005")
 * This converts to a human-readable per-million format
 */
export function formatPricePerMillion(pricePerToken: string | number): string {
  const price = typeof pricePerToken === 'string' ? parseFloat(pricePerToken) : pricePerToken
  if (isNaN(price) || price === 0) return '$0.00'
  
  const pricePerMillion = price * 1_000_000
  
  // Format based on magnitude
  if (pricePerMillion >= 1) {
    return `$${pricePerMillion.toFixed(2)}`
  } else if (pricePerMillion >= 0.01) {
    return `$${pricePerMillion.toFixed(3)}`
  } else {
    return `$${pricePerMillion.toFixed(4)}`
  }
}

export function formatContextLength(contextLength: number): string {
  // 1,000,000+ -> "1M", "1.05M", "2M"; smaller -> "500K", "524K"
  if (contextLength >= 1_000_000) {
    return `${parseFloat((contextLength / 1_000_000).toFixed(2))}M`
  }
  return `${Math.round(contextLength / 1000)}K`
}

export function calculateEstimatedCost(
  inputTokens: number,
  outputTokens: number,
  model: AIModel | undefined
): { estimatedCost: number; contextUsage: number } {
  if (!model || !model.pricing) {
    return { estimatedCost: 0, contextUsage: 0 }
  }

  // OpenRouter API returns pricing per token (e.g. "0.000005")
  const promptPricePerToken = parseFloat(model.pricing.prompt) || 0
  const completionPricePerToken = parseFloat(model.pricing.completion) || 0

  // Calculate total cost
  const inputCost = inputTokens * promptPricePerToken
  const outputCost = outputTokens * completionPricePerToken
  
  const estimatedCost = inputCost + outputCost

  // Calculate context usage percentage
  const totalTokens = inputTokens + outputTokens
  const contextLimit = model.context_length || 128000 // Default fallback
  const contextUsage = Math.min(100, (totalTokens / contextLimit) * 100)

  return { estimatedCost, contextUsage }
}
