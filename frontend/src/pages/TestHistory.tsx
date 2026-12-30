import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardList, FolderOpen, Plus, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { List, ListRow, RowActions, RowText, rowLinkClass } from '@/components/List'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { ScoreSparkline } from '@/components/ScoreSparkline'
import { AssignSubjectDialog, type AssignTarget } from '@/components/SubjectAssignment'
import { toast } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { queryKeys } from '@/lib/constants'
import { t } from '@/lib/i18n'
import { cn, formatDay, getScoreColor } from '@/lib/utils'
import { subjectsApi, testsApi } from '@/services/api'
import type { Test } from '@/types'

const nameOf = (test: Test) => test.config_title || t.tests.fallbackName(test.id)

/** All tests: the open ones first, then the finished ones with their result. */
export default function TestHistory() {
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<Test | null>(null)
  const [assigning, setAssigning] = useState<AssignTarget | null>(null)

  const { data: tests = [], isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.tests,
    queryFn: testsApi.list,
  })
  // Only names the subjects
  const { data: subjects = [] } = useQuery({ queryKey: queryKeys.subjects, queryFn: subjectsApi.list })

  const deleteMutation = useMutation({
    mutationFn: testsApi.delete,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.tests })
      queryClient.invalidateQueries({ queryKey: queryKeys.templates })
      setDeleting(null)
      toast.success(t.tests.deleted)
    },
    onError: (err) => toast.error(err.message || t.subjects.testDeleteFailed),
  })

  if (isLoading || error) return <QueryState loading={isLoading} error={error} onRetry={refetch} />

  const open = tests.filter((test) => test.status !== 'completed')
  const finished = tests.filter((test) => test.status === 'completed')

  const row = (test: Test) => {
    const isFinished = test.status === 'completed'
    // Every attempt of the same test, oldest first
    const scores = finished
      .filter((other) => other.config_id === test.config_id && other.score !== null)
      .map((other) => other.score!)
      .reverse()
    return (
      <ListRow key={test.id} interactive>
        <RowText
          title={
            <Link to={isFinished ? `/results/${test.id}` : `/test/${test.id}`} className={rowLinkClass}>
              {nameOf(test)}
            </Link>
          }
          details={[
            subjects.find((subject) => subject.id === test.subject_id)?.title,
            t.count.questions(test.total_questions),
            formatDay(test.completed_at ?? test.created_at),
          ]
            .filter(Boolean)
            .join(', ')}
        />
        {isFinished && scores.length > 1 && (
          <ScoreSparkline scores={scores} className="hidden shrink-0 text-muted-foreground sm:block" />
        )}
        <span
          className={cn(
            'shrink-0 font-semibold',
            isFinished ? getScoreColor(test.score ?? 0) : 'text-brand'
          )}
        >
          {isFinished
            ? t.percent(test.score ?? 0)
            : test.status === 'in_progress'
              ? t.tests.continue
              : t.tests.start}
        </span>
        <RowActions label={t.moreFor(nameOf(test))}>
          {/* Old tests hang on a template, which never gets a subject */}
          {!test.from_template && (
            <>
              <DropdownMenuItem
                onClick={() =>
                  setAssigning({
                    kind: 'test-config',
                    id: test.config_id,
                    title: nameOf(test),
                    subjectId: test.subject_id,
                  })
                }
              >
                <FolderOpen className="mr-2 h-4 w-4" />
                {t.assign.title}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleting(test)}>
            <Trash2 className="mr-2 h-4 w-4" />
            {t.delete}
          </DropdownMenuItem>
        </RowActions>
      </ListRow>
    )
  }

  return (
    <div>
      <PageHeader
        title={t.tests.title}
        actions={
          tests.length > 0 && (
            <Button variant="outline" asChild>
              <Link to="/create">
                <Plus className="mr-2 h-4 w-4" />
                {t.tests.add}
              </Link>
            </Button>
          )
        }
      />
      {tests.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={t.tests.empty}
          description={t.tests.emptyText}
          className="mt-6"
          action={
            <Button asChild>
              <Link to="/create">{t.tests.add}</Link>
            </Button>
          }
        />
      ) : (
        <>
          {open.length > 0 && <List className="mt-5">{open.map(row)}</List>}
          {finished.length > 0 && <List className="mt-5">{finished.map(row)}</List>}
        </>
      )}

      <AssignSubjectDialog target={assigning} subjects={subjects} onClose={() => setAssigning(null)} />
      <ConfirmDialog
        open={deleting !== null}
        title={t.tests.deleteTitle(deleting ? nameOf(deleting) : '')}
        text={t.tests.deleteText}
        action={t.delete}
        pending={deleteMutation.isPending}
        onConfirm={() => deleting && deleteMutation.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </div>
  )
}
