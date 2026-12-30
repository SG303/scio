import { t } from '@/lib/i18n'
import { ratingStyles } from '@/lib/studyColors'
import { cn } from '@/lib/utils'

type RatingBreakdownProps = {
  stats: { again: number; hard: number; good: number; easy: number }
  className?: string
}

/** How often each rating was given, as a bar and as numbers. */
export function RatingBreakdown({ stats, className }: RatingBreakdownProps) {
  const total = stats.again + stats.hard + stats.good + stats.easy
  return (
    <div className={className}>
      <div
        className="flex h-1.5 gap-0.5"
        role="img"
        aria-label={t.summary.ratings(stats.again, stats.hard, stats.good, stats.easy)}
      >
        {total > 0 &&
          ratingStyles
            .filter(({ key }) => stats[key] > 0)
            .map(({ key, fill }) => (
              <div key={key} className={fill} style={{ width: `${(stats[key] / total) * 100}%` }} />
            ))}
      </div>
      <dl className="mt-4 grid grid-cols-4 gap-2" aria-hidden>
        {ratingStyles.map(({ key, fill }) => (
          <div key={key}>
            <dt className="flex items-center gap-1.5 whitespace-nowrap text-[13px] text-muted-foreground">
              <span className={cn('h-2 w-2 rounded-[2px]', fill)} />
              {t.rating[key]}
            </dt>
            <dd className="mt-0.5 text-lg font-semibold">{stats[key]}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
