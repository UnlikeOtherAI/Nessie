import type { DevWorkSession } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

export function DevWriterLineage({ session, compact }: { session?: DevWorkSession; compact?: boolean }) {
  const { t } = useTranslation('executors')
  const row = session?.lineage
  if (!row) return null
  return (
    <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere] text-xs text-[color:var(--tx2)]">
      {row.branch ? <span dir="ltr">{row.repository} · {row.branch} → {row.base}
        {row.head ? ' · ' + row.head.slice(0, 12) : ''}</span> : null}
      {!compact ? (
        <>
          <span>{t('writer.session')} · {[row.parentThreadId, row.threadId ?? row.requestKey].filter(Boolean).join(' → ')}
            {' · '}<span className="whitespace-nowrap">{t('writer.generation')} {row.generation}</span></span>
          <span>{t('writer.configured')} · {row.configuredModel ?? '—'} / {row.configuredEffort ?? '—'}</span>
          <span>{t('writer.observed')} · {row.observedModel ?? '—'} / {row.observedEffort ?? '—'}</span>
        </>
      ) : null}
    </span>
  )
}
