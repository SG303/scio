import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FolderOpen, Plus } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { LinkRow } from '@/components/List'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
import { queryKeys } from '@/lib/constants'
import { t } from '@/lib/i18n'
import { subjectsApi } from '@/services/api'
import CreateSubjectDialog from './CreateSubjectDialog'

export default function SubjectsPage() {
  const [creating, setCreating] = useState(false)
  const { data: subjects = [], isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.subjects,
    queryFn: subjectsApi.list,
  })

  if (isLoading || error) return <QueryState loading={isLoading} error={error} onRetry={refetch} />

  return (
    <div>
      <PageHeader
        title={t.subjects.title}
        actions={
          subjects.length > 0 && (
            <Button variant="outline" onClick={() => setCreating(true)}>
              <Plus className="mr-2 h-4 w-4" />
              {t.subjects.add}
            </Button>
          )
        }
      />
      {subjects.length === 0 ? (
        <EmptyState
          icon={FolderOpen}
          title={t.subjects.empty}
          description={t.subjects.emptyText}
          className="mt-6"
          action={<Button onClick={() => setCreating(true)}>{t.subjects.add}</Button>}
        />
      ) : (
        <div className="mt-5">
          {subjects.map((subject) => (
            <LinkRow
              key={subject.id}
              to={`/subjects/${subject.id}`}
              title={subject.title}
              value={
                <>
                  {t.count.decks(subject.deck_count)}, {t.count.tests(subject.test_count)}
                  {subject.due_cards > 0 && ', '}
                  {subject.due_cards > 0 && (
                    <span className="text-brand">{t.start.subjectDue(subject.due_cards)}</span>
                  )}
                </>
              }
            />
          ))}
        </div>
      )}
      <CreateSubjectDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}
