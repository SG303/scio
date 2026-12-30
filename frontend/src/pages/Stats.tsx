import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { queryKeys } from '@/lib/constants'
import { locale, t } from '@/lib/i18n'
// One series palette for every chart: the accent for activity, the semantic
// tokens for card states and scores.
import { cardStates } from '@/lib/studyColors'
import { averageScore } from '@/lib/tests'
import { cn, getScoreBgColor } from '@/lib/utils'
import { flashcardsApi, testsApi } from '@/services/api'
import type { SubjectScoreSeries } from '@/types'

const formatDate = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T00:00:00`).toLocaleDateString(locale(), options)
const seconds = (ms: number) => t.stats.seconds((ms / 1000).toFixed(1))

function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold">{title}</h2>
      {note && <p className="mt-1 text-[13px] text-muted-foreground">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

/** Name on the left, value on the right. */
function Row({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-1.5">
      <dt className="min-w-0">{name}</dt>
      <dd className="shrink-0 text-muted-foreground">{children}</dd>
    </div>
  )
}

/**
 * Looking back: reviews per day, streak and tests, card states, answer time
 * and scores. All charts are plain CSS (no chart library).
 */
export default function Stats() {
  const { data: analytics, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.analytics,
    queryFn: flashcardsApi.getAnalytics,
  })
  // Only add their rows
  const { data: streak } = useQuery({ queryKey: queryKeys.streak, queryFn: flashcardsApi.getStreak })
  const { data: tests } = useQuery({ queryKey: queryKeys.tests, queryFn: testsApi.list })

  if (isLoading || error || !analytics) {
    return <QueryState loading={isLoading} error={error} onRetry={refetch} />
  }

  const days = analytics.reviews_per_day
  const maxReviews = Math.max(...days.map((day) => day.reviews), 1)
  const total = days.reduce((sum, day) => sum + day.reviews, 0)
  const states = analytics.state_distribution
  const stateTotal = states.new + states.learning + states.review
  const maxDeckTime = Math.max(...analytics.per_deck.map((deck) => deck.avg_time_ms ?? 0), 1)
  const finished = tests?.filter((test) => test.status === 'completed').length ?? 0
  const average = averageScore(tests ?? [])

  return (
    <div>
      <PageHeader title={t.stats.title} />

      <p className="mt-7 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-[5rem] font-semibold leading-[0.9] tracking-[-0.07em] text-brand">{total}</span>
        <span className="text-lg text-muted-foreground">{t.stats.inDays(days.length)}</span>
      </p>

      <h2 className="sr-only">{t.stats.perDay}</h2>
      <div className="mt-8 flex h-36 items-end gap-1 sm:gap-1.5">
        {days.map((day) => (
          <div
            key={day.date}
            className="flex h-full flex-1 flex-col items-center justify-end gap-1"
            title={t.stats.onDay(formatDate(day.date, { day: 'numeric', month: 'short' }), day.reviews)}
          >
            <span className="hidden text-[11px] text-muted-foreground sm:block">{day.reviews || ''}</span>
            <div
              className={cn('w-full rounded-t-[2px]', day.reviews > 0 ? 'bg-brand' : 'bg-secondary')}
              style={{ height: day.reviews > 0 ? `${Math.max((day.reviews / maxReviews) * 85, 3)}%` : '3px' }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[13px] text-muted-foreground">
        {[days[0], days[days.length - 1]].map(
          (day, i) => day && <span key={i}>{formatDate(day.date, { day: 'numeric', month: 'short' })}</span>
        )}
      </div>

      <dl className="mt-7">
        {streak && <Row name={t.stats.longest}>{t.stats.days(streak.longest_streak)}</Row>}
        {tests && <Row name={t.stats.testsTaken}>{finished}</Row>}
        {average !== null && <Row name={t.stats.average}>{t.percent(average)}</Row>}
      </dl>

      <Section title={t.stats.states} note={t.count.cards(stateTotal)}>
        <div className="flex h-1.5 gap-0.5" aria-hidden>
          {cardStates
            .filter(({ key }) => states[key] > 0)
            .map(({ key, className }) => (
              <div key={key} className={className} style={{ width: `${(states[key] / stateTotal) * 100}%` }} />
            ))}
        </div>
        <dl className="mt-3">
          {cardStates.map(({ key, className }) => (
            <Row
              key={key}
              name={
                <span className="flex items-center gap-2.5">
                  <span className={cn('h-2 w-2 rounded-[2px]', className)} aria-hidden />
                  {t.card[key]}
                </span>
              }
            >
              {states[key]}
              {stateTotal > 0 && `, ${t.percent(Math.round((states[key] / stateTotal) * 100))}`}
            </Row>
          ))}
        </dl>
      </Section>

      <Section
        title={t.stats.time}
        note={
          analytics.avg_answer_time_ms !== null
            ? t.stats.timeOverall((analytics.avg_answer_time_ms / 1000).toFixed(1))
            : t.stats.timeNone
        }
      >
        <ul className="space-y-3.5">
          {analytics.per_deck.map((deck) => (
            <li key={deck.deck_id}>
              <div className="flex items-baseline justify-between gap-6">
                <span className="min-w-0 truncate">{deck.deck_title}</span>
                <span className="shrink-0 text-[13px] text-muted-foreground">
                  {[deck.avg_time_ms !== null && seconds(deck.avg_time_ms), t.stats.ratings(deck.review_count)]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </div>
              <div className="mt-1.5 h-[3px] bg-secondary">
                <div
                  className="h-full bg-brand"
                  style={{ width: `${((deck.avg_time_ms ?? 0) / maxDeckTime) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </Section>

      <Section title={t.stats.scores}>
        {analytics.subject_scores.length === 0 ? (
          <p className="text-muted-foreground">{t.stats.scoresNone}</p>
        ) : (
          <div className="space-y-6">
            {analytics.subject_scores.map((series) => (
              <SubjectScores key={series.subject_id} series={series} />
            ))}
          </div>
        )}
      </Section>
    </div>
  )
}

function SubjectScores({ series: { subject_title, points } }: { series: SubjectScoreSeries }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-6">
        <span className="min-w-0 truncate">{subject_title}</span>
        <span className="shrink-0 text-[13px] text-muted-foreground">
          {t.stats.last(points.length, points[points.length - 1].score)}
        </span>
      </div>
      <div className="mt-2 flex h-12 items-end gap-1" aria-hidden>
        {points.map((point) => (
          <div
            key={point.test_id}
            className={cn('max-w-8 flex-1 rounded-t-[2px]', getScoreBgColor(point.score))}
            style={{ height: `${Math.max(point.score, 4)}%` }}
            title={`${formatDate(point.date, { day: 'numeric', month: 'short' })}: ${t.percent(point.score)}`}
          />
        ))}
      </div>
    </div>
  )
}
