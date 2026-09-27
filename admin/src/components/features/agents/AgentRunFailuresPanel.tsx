import { useAgentRunFailures } from '../../../facades/agents/queries'
import { SectionLabel } from '../../primitives/SectionLabel'
import { EmptyState } from '../../shared/EmptyState'
import { formatTimestamp } from '../triggers/trigger-presentation'

type AgentRunFailuresPanelProps = {
  agentId: string
}

export const AgentRunFailuresPanel = ({ agentId }: AgentRunFailuresPanelProps) => {
  const { t } = useTranslation('agents')
  const { data, isError, isPending } = useAgentRunFailures(agentId)
  const failures = data?.failures ?? []

  if (isPending) {
    return (
      <section className="admin-card p-4">
        <SectionLabel>{t('runFailures.title')}</SectionLabel>
        <div className="mt-3 text-sm text-[color:var(--tx3)]">{t('runFailures.loading')}</div>
      </section>
    )
  }

  if (isError) {
    return (
      <section className="admin-card p-4">
        <SectionLabel>{t('runFailures.title')}</SectionLabel>
        <div className="mt-3 text-sm text-[color:var(--tx3)]">{t('runFailures.loadFailed')}</div>
      </section>
    )
  }

  if (failures.length === 0) {
    return (
      <section className="admin-card p-4">
        <SectionLabel>{t('runFailures.title')}</SectionLabel>
        <div className="mt-3">
          <EmptyState>{t('runFailures.empty')}</EmptyState>
        </div>
      </section>
    )
  }

  return (
    <section className="admin-card p-4">
      <SectionLabel>{t('runFailures.title')}</SectionLabel>
      <div className="mt-3 grid gap-3">
        {failures.map((failure) => (
          <div
            key={failure.runId}
            className="rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-3"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[color:var(--tx2)]">
                {t('runFailures.run', { runId: failure.runId.slice(0, 8) })}
              </span>
              <span className="text-xs text-[color:var(--tx3)]">
                {formatTimestamp(failure.failedAt)}
              </span>
            </div>
            <div className="mt-1 text-sm text-[color:var(--tx)]">{t('runFailures.messageUnavailable')}</div>
          </div>
        ))}
      </div>
    </section>
  )
}
import { useTranslation } from 'react-i18next'
