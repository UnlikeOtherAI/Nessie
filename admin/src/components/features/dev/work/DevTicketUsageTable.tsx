import type { DevTicketAgentUsageRow, DevTicketUsage } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { formatCompactNumber } from '../../../../i18n/formatters'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'

type HarnessRow = DevTicketUsage['rows'][number]

const KNOWN_PROVIDERS = new Set(['codex', 'claudeAgent', 'antigravity', 'opencode', 'gemini', 'cursor'])

/**
 * What the ticket used, split between Nessie's own agents (showing whether
 * Nessie bills the customer or a personal/local plan paid) and external coding
 * harnesses (T3 Code sessions and their delegated subagents, not billed by
 * Nessie). A count nobody reported says so; partial runs are marked as minimums.
 */
export const DevTicketUsageTable = ({ usage }: { usage: DevTicketUsage }) => {
  const { t, i18n } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const providerLabel = (provider: string | null | undefined) => {
    if (!provider) return null
    return KNOWN_PROVIDERS.has(provider) ? t(`ticket.usage.provider.${provider}`) : provider
  }
  const amount = (incomplete: boolean, value: number | null) => {
    if (value === null) return t('ticket.usage.notReported')
    const compact = formatCompactNumber(value, locale)
    return incomplete ? t('ticket.usage.atLeast', { amount: compact }) : compact
  }
  const counted = (incomplete: boolean, value: number | null) => (
    <span className="tabular-nums" title={value === null ? undefined : value.toLocaleString(locale)}>
      {amount(incomplete, value)}
    </span>
  )
  const agentRows: readonly DevTicketAgentUsageRow[] = usage.agentRows ?? []
  return (
    <div className="grid gap-4" data-testid="dev-ticket-usage">
      {agentRows.length ? (
        <div className="grid gap-2" data-testid="dev-ticket-usage-nessie">
          <div className="grid gap-0.5">
            <h4 className="text-sm font-semibold text-[color:var(--tx)]">{t('ticket.usage.nessie.title')}</h4>
            <p className="text-xs text-[color:var(--tx2)]">{t('ticket.usage.nessie.description')}</p>
          </div>
          <DataTable
            columns={[
              { key: 'agent', header: t('ticket.columns.session'), render: row => (
                <span className="grid min-w-0 gap-0.5 py-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Pill size="sm" tone={row.billing === 'billed' ? 'accent' : 'muted'}>
                      {t(`ticket.usage.nessie.billing.${row.billing}`)}
                    </Pill>
                    <span className="text-xs text-[color:var(--tx3)]">{row.provider}</span>
                  </span>
                  <strong className="min-w-0 break-words font-semibold">{row.model}</strong>
                  <span className="text-xs text-[color:var(--tx2)]">
                    {t('ticket.usage.nessie.calls', { amount: row.calls })}
                  </span>
                  <span className="text-xs text-[color:var(--tx2)] @3xl:hidden">
                    {[
                      t('ticket.usage.line.input', { amount: amount(false, row.inputTokens) }),
                      t('ticket.usage.line.cached', { amount: amount(false, row.cacheReadTokens) }),
                      t('ticket.usage.line.output', { amount: amount(false, row.outputTokens) }),
                    ].join(' · ')}
                  </span>
                </span>
              ) },
              { key: 'input', header: t('ticket.usage.input'), align: 'right', hideWhenNarrow: true,
                render: row => counted(false, row.inputTokens) },
              { key: 'cached', header: t('ticket.usage.cached'), align: 'right', hideWhenNarrow: true,
                render: row => counted(false, row.cacheReadTokens) },
              { key: 'output', header: t('ticket.usage.output'), align: 'right', hideWhenNarrow: true,
                render: row => counted(false, row.outputTokens) },
            ]}
            empty={t('ticket.usage.none')}
            expandable={false}
            label={t('ticket.usage.nessie.title')}
            rowKey={row => JSON.stringify([row.billing, row.provider, row.model])}
            rows={agentRows}
            stackBelowSm
          />
        </div>
      ) : null}
      {usage.rows.length || !agentRows.length ? (
        <div className="grid gap-2" data-testid="dev-ticket-usage-harnesses">
          <div className="grid gap-0.5">
            <h4 className="text-sm font-semibold text-[color:var(--tx)]">{t('ticket.usage.harnesses.title')}</h4>
            <p className="text-xs text-[color:var(--tx2)]">{t('ticket.usage.harnesses.description')}</p>
          </div>
          <DataTable<HarnessRow>
            columns={[
              { key: 'session', header: t('ticket.columns.session'), render: row => (
                <span className="grid min-w-0 gap-0.5 py-1">
                  <span className="text-xs text-[color:var(--tx3)]">
                    {[t(`sessionRole.${row.role}`), providerLabel(row.provider)].filter(Boolean).join(' · ')}
                  </span>
                  <strong className="min-w-0 break-words font-semibold">
                    {[row.models.join(', ') || t('ticket.usage.unknownModel'), row.effort].filter(Boolean).join(' · ')}
                  </strong>
                  <span className="text-xs text-[color:var(--tx2)]">
                    {[
                      t('ticket.usage.runs', { amount: row.runs }),
                      row.failedRuns ? t('ticket.usage.failed', { amount: row.failedRuns }) : null,
                      row.restarts ? t('ticket.usage.restarts', { amount: row.restarts }) : null,
                    ].filter(Boolean).join(' · ')}
                  </span>
                  <span className="text-xs text-[color:var(--tx2)] @3xl:hidden">
                    {[
                      t('ticket.usage.line.input', { amount: amount(Boolean(row.incompleteRuns), row.inputTokens) }),
                      t('ticket.usage.line.cached', { amount: amount(Boolean(row.incompleteRuns), row.cacheReadTokens) }),
                      t('ticket.usage.line.output', { amount: amount(Boolean(row.incompleteRuns), row.outputTokens) }),
                    ].join(' · ')}
                  </span>
                </span>
              ) },
              { key: 'input', header: t('ticket.usage.input'), align: 'right', hideWhenNarrow: true,
                render: row => counted(Boolean(row.incompleteRuns), row.inputTokens) },
              { key: 'cached', header: t('ticket.usage.cached'), align: 'right', hideWhenNarrow: true,
                render: row => counted(Boolean(row.incompleteRuns), row.cacheReadTokens) },
              { key: 'output', header: t('ticket.usage.output'), align: 'right', hideWhenNarrow: true,
                render: row => counted(Boolean(row.incompleteRuns), row.outputTokens) },
            ]}
            empty={t('ticket.usage.none')}
            expandable={false}
            label={t('ticket.usage.harnesses.title')}
            rowKey={row => JSON.stringify([row.role, row.provider ?? null, row.models, row.effort])}
            rows={usage.rows}
            stackBelowSm
          />
          {usage.missingRuns ? (
            <p className="text-sm text-[color:var(--tx2)]">{t('ticket.usage.missing', { amount: usage.missingRuns })}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
