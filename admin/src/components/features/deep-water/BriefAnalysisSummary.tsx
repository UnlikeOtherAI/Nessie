import type { DeepWaterBriefAnalysis, DeepWaterBriefDepth } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { complexityLabel, depthLabel } from './research-presentation'

/**
 * The planner's read of the question: how it would go about it, how hard it
 * is, what sources it expects and what to be careful of — and the depth it
 * suggests, which the person can take with one tap. The planner never sets the
 * depth by suggesting it; "How thorough" is still the person's to choose.
 */
export const BriefAnalysisSummary = ({
  analysis,
  currentDepth,
  onUseSuggestedDepth,
}: {
  analysis: DeepWaterBriefAnalysis | null
  currentDepth: DeepWaterBriefDepth
  /** Null when the viewer cannot change the brief. */
  onUseSuggestedDepth: (() => void) | null
}) => {
  const { t } = useTranslation('deepWater')
  if (!analysis) return null
  const facts: Array<[string, string]> = [
    [t('analysis.complexity'), complexityLabel(analysis.complexity)],
    [t('analysis.sourceFreshness'), analysis.dataFreshness],
    [t('analysis.reliability'), analysis.estimatedReliability],
  ]
  return (
    <details className="border-t border-[color:var(--sep)]" data-testid="research-brief-analysis">
      <summary className="cursor-pointer py-3 text-sm font-medium text-[color:var(--tx)]">{t('analysis.title')}</summary>
      <div className="flex flex-col gap-2 pb-2">
        {analysis.approach ? <p className="text-sm text-[color:var(--tx)]">{analysis.approach}</p> : null}
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          {facts.filter(([, value]) => value.trim() !== '').map(([label, value]) => (
            <div className="contents" key={label}>
              <dt className="text-[color:var(--tx3)]">{label}</dt>
              <dd className="text-[color:var(--tx2)]">{value}</dd>
            </div>
          ))}
          {analysis.sourceTypes.length > 0 ? (
            <div className="contents">
              <dt className="text-[color:var(--tx3)]">{t('analysis.sources')}</dt>
              <dd className="text-[color:var(--tx2)]">{analysis.sourceTypes.join(', ')}</dd>
            </div>
          ) : null}
        </dl>
        {analysis.caveats.length > 0 ? (
          <ul className="list-disc pl-5 text-sm text-[color:var(--tx2)]">
            {analysis.caveats.map((caveat) => <li key={caveat}>{caveat}</li>)}
          </ul>
        ) : null}
        <p className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx)]" data-testid="research-suggested-depth">
          <span>
            {t('analysis.suggestedDepth')}: <strong>{depthLabel(analysis.recommendedDepth)}</strong>
          </span>
          {onUseSuggestedDepth && analysis.recommendedDepth !== currentDepth ? (
            <button
              className="admin-button admin-button-secondary min-h-11!"
              onClick={onUseSuggestedDepth}
              type="button"
            >
              {t('analysis.useDepth', { depth: depthLabel(analysis.recommendedDepth) })}
            </button>
          ) : null}
        </p>
      </div>
    </details>
  )
}
