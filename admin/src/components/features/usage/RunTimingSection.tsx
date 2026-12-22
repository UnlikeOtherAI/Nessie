import { useTranslation } from 'react-i18next'
import { useRunTiming } from '../../../facades/usage/telemetry'
import i18n from '../../../i18n/i18n'
import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import { QueryState } from '../../shared/QueryState'
import {
  formatStageDuration,
  runTimingLines,
  type RunTimingFormat,
  type RunTimingText,
} from './run-timing-presentation'
import { formatTokens } from './usage-format'

// Resolved per call, so a language change reformats the next render.
const duration = (ms: number): string =>
  formatStageDuration(ms, i18n.resolvedLanguage || i18n.language || 'en-GB')

const FORMAT: RunTimingFormat = { count: formatTokens, duration }

export function useTimingRecord(runId: string) {
  const { t } = useTranslation('operations')
  const query = useRunTiming(runId, true)
  const text = ({ key, values }: RunTimingText): string => t(key, Object.fromEntries(
    Object.entries(values ?? {}).map(([name, value]) => [name, typeof value === 'string' ? value : t(value.key)]),
  ))
  return { t, query, text, duration, format: FORMAT }
}

const RunTimingRecord = ({ runId }: { runId: string }) => {
  const { t, query, text } = useTimingRecord(runId)
  return (
    <QueryState query={query} loadingLabel={t('runTiming.loading')} errorLabel={t('runTiming.loadFailed')}>
      {() => {
        const stages = query.data?.stages
        if (!stages) return <p className="text-sm text-[color:var(--tx3)]">{t('runTiming.unavailable')}</p>
        return (
          <div className="grid gap-2">
            <p className="text-sm text-[color:var(--tx2)]">
              {t('runTiming.total', { total: duration(Math.max(0, stages.deliveredMs)) })}
            </p>
            <ul className="divide-y divide-[color:var(--sep)]">
              {runTimingLines(stages, FORMAT).map((line) => (
                <li className="flex items-start justify-between gap-3 py-2 text-sm" data-testid="run-timing-line"
                  key={line.id}>
                  <div className="grid min-w-0 gap-0.5">
                    <span className="text-[color:var(--tx)]">{text(line.label)}</span>
                    {line.details.length > 0 ? (
                      <span className="text-xs text-[color:var(--tx2)]">{line.details.map(text).join(' · ')}</span>
                    ) : null}
                    {line.group ? (
                      <div className="grid gap-0.5 text-xs text-[color:var(--tx2)]" data-testid="run-timing-memory">
                        <span>{text(line.group.label)}</span>
                        <ul className="grid gap-0.5 ps-3">
                          {line.group.rows.map((row) => <li key={row.key}>{text(row)}</li>)}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                  <span className="shrink-0 tabular-nums text-[color:var(--tx2)]">
                    {duration(line.durationMs)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )
      }}
    </QueryState>
  )
}

/**
 * Where a run's time went — the queue, getting ready, each model call with
 * where it ran and how big its prompt was, and delivering the reply. One
 * component for every Run details surface. Operational telemetry, so it
 * renders only for a platform operator, the same gate the timing read has.
 */
export const RunTimingSection = ({ className, runId }: { className?: string; runId: string }) => {
  const { t } = useTranslation('operations')
  const isSuperAdmin = useIsSuperAdmin()
  if (!isSuperAdmin) return null
  return (
    <section className={['grid gap-2', className].filter(Boolean).join(' ')} data-testid="run-timing">
      <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('runTiming.title')}</h3>
      <RunTimingRecord runId={runId} />
    </section>
  )
}
