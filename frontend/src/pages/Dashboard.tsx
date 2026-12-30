import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Bar } from '@/components/Bar'
import { EmptyState } from '@/components/EmptyState'
import { PendingReviewsNotice } from '@/components/flashcards/PendingReviewsNotice'
import { Brand, NewMenu } from '@/components/layout/Brand'
import { LinkRow, textButtonClass } from '@/components/List'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { queryKeys } from '@/lib/constants'
import { deckIsStudiable } from '@/lib/decks'
import { t } from '@/lib/i18n'
import { readStudyList } from '@/lib/offlineQueue'
import { MAX_MIXED_DECKS, studyTargetKey, studyTargetOf, studyTargetPath } from '@/lib/studyTarget'
import { averageScore } from '@/lib/tests'
import { flashcardsApi, subjectsApi, testsApi } from '@/services/api'

const SHOWN_SUBJECTS = 5

/** What is due, one button to study it, and a row for everything else. */
export default function Dashboard() {
  const online = useOnlineStatus()
  const stats = useQuery({ queryKey: queryKeys.flashcardStats, queryFn: flashcardsApi.getGlobalStats })
  const streak = useQuery({ queryKey: queryKeys.streak, queryFn: flashcardsApi.getStreak })
  const tests = useQuery({ queryKey: queryKeys.tests, queryFn: testsApi.list })
  const decks = useQuery({ queryKey: queryKeys.flashcardDecks, queryFn: flashcardsApi.listDecks })
  // Only hides its rows when it fails
  const { data: subjects = [] } = useQuery({ queryKey: queryKeys.subjects, queryFn: subjectsApi.list })

  const all = [stats, streak, tests, decks]
  const isLoading = all.some((query) => query.isLoading)
  const error = all.find((query) => query.error)?.error
  if (isLoading || error || !stats.data || !streak.data || !tests.data || !decks.data) {
    // A server that is down must not look like an empty Scio
    return (
      <QueryState loading={isLoading} error={error} onRetry={() => all.forEach((query) => query.refetch())} />
    )
  }

  const { due_reviews, new_available, total_cards } = stats.data
  const due = due_reviews + new_available
  const { current_streak, reviews_today, daily_goal } = streak.data

  // Everything that is due, in one session
  const target = studyTargetOf(
    decks.data
      .filter(deckIsStudiable)
      .map((deck) => deck.id)
      .slice(0, MAX_MIXED_DECKS)
  )
  // Without a connection only what this device has loaded before
  const canStudy = target !== null && (online || readStudyList(studyTargetKey(target)) !== null)

  const dueSubjects = subjects
    .filter((subject) => subject.due_cards > 0)
    .sort((a, b) => b.due_cards - a.due_cards || a.title.localeCompare(b.title))
    .slice(0, SHOWN_SUBJECTS)
  const running = tests.data.find((test) => test.status === 'in_progress')
  const latest = tests.data.find((test) => test.status === 'completed')
  const average = averageScore(tests.data)

  return (
    <div>
      <h1 className="sr-only">{t.nav.home}</h1>
      <div className="flex min-h-11 items-center justify-between nav:justify-end">
        <div className="nav:hidden">
          <Brand />
        </div>
        <NewMenu />
      </div>
      <PendingReviewsNotice className="mt-4" />

      {total_cards === 0 ? (
        <EmptyState
          title={t.start.empty}
          description={t.start.emptyText}
          className="mt-8"
          action={
            <>
              <Button asChild>
                <Link to="/flashcards/create">{t.decks.add}</Link>
              </Button>
              <Link to="/documents" className={textButtonClass}>
                {t.start.addDocuments}
              </Link>
            </>
          }
        />
      ) : (
        <>
          <p className="mt-9 flex items-baseline gap-4 nav:mt-6">
            <span className="text-[7rem] font-semibold leading-[0.9] tracking-[-0.07em] text-brand nav:text-[9.5rem]">
              {due}
            </span>
            <span className="text-[1.75rem] text-muted-foreground nav:text-4xl">{t.start.due}</span>
          </p>
          <p className="mb-7 mt-5 text-muted-foreground">
            {due > 0 ? t.start.review(due_reviews, new_available) : t.start.allDone}
          </p>
          {due > 0 ? (
            <Button asChild className="h-[3.25rem] w-full text-base font-semibold nav:h-11 nav:w-auto nav:min-w-56">
              <Link to={canStudy ? studyTargetPath(target) : '/flashcards'}>{t.start.study}</Link>
            </Button>
          ) : (
            <Link to="/flashcards" className={textButtonClass}>
              {t.start.toDecks}
            </Link>
          )}

          <div className="mt-8 nav:max-w-sm">
            <p className="flex justify-between text-[13px] text-muted-foreground">
              <span>{t.start.goal(reviews_today, daily_goal)}</span>
              <span>{current_streak > 0 ? t.start.streak(current_streak) : t.start.streakNone}</span>
            </p>
            <Bar percent={(reviews_today / daily_goal) * 100} label={t.start.goalLabel} className="mt-2.5" />
          </div>
        </>
      )}

      {dueSubjects.length > 0 && (
        <div className="mt-9">
          {dueSubjects.map((subject) => (
            <LinkRow
              key={subject.id}
              to={`/subjects/${subject.id}`}
              title={subject.title}
              value={t.start.subjectDue(subject.due_cards)}
            />
          ))}
        </div>
      )}

      <div className="mt-6">
        {running && (
          <LinkRow
            to={`/test/${running.id}`}
            title={t.start.resumeTest}
            value={t.start.answered(
              running.config_title ?? t.nav.tests,
              running.answered_questions,
              running.total_questions
            )}
          />
        )}
        {latest && (
          <LinkRow
            to="/tests"
            title={t.start.recentTests}
            value={`${latest.config_title ?? t.nav.tests}, ${t.percent(latest.score ?? 0)}`}
          />
        )}
        {(total_cards > 0 || latest) && (
          <LinkRow
            to="/stats"
            title={t.start.lookBack}
            value={average === null ? undefined : t.nav.average(average)}
          />
        )}
      </div>
    </div>
  )
}
