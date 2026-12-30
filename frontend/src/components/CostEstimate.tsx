import { SummaryList } from '@/components/SummaryList'
import { locale, t } from '@/lib/i18n'
import { formatContextLength } from '@/lib/utils'

export type CostEstimates = {
  inputTokens: number
  outputTokens: number
  estimatedCost: number
  contextUsage: number
  contextLimit: number
  hasPricing: string | boolean | undefined
  /** Subscription model ("Claude"/"ChatGPT"): no per-use cost, counts toward plan limits. */
  subscriptionPlan: string | null
  numBatches: number
}

/** Estimated cost and size of a generation. */
export function CostEstimate({ estimates }: { estimates: CostEstimates }) {
  const { inputTokens, outputTokens, numBatches } = estimates
  const tokens = (count: number) => count.toLocaleString(locale())
  return (
    <div className="space-y-2">
      <SummaryList
        rows={[
          [
            t.create.cost,
            estimates.subscriptionPlan
              ? t.create.costInPlan(estimates.subscriptionPlan)
              : estimates.hasPricing
                ? `$${estimates.estimatedCost.toFixed(4)}`
                : t.create.costUnknown,
          ],
          [
            t.create.context,
            t.create.contextUsed(estimates.contextUsage.toFixed(1), formatContextLength(estimates.contextLimit)),
          ],
        ]}
      />
      <p className="text-[13px] text-muted-foreground">
        {t.create.tokens(tokens(inputTokens), tokens(outputTokens))}
        {numBatches > 1 && `, ${t.create.calls(numBatches)}`}
      </p>
      {estimates.contextUsage > 100 && <p className="text-destructive">{t.create.overLimit}</p>}
    </div>
  )
}
