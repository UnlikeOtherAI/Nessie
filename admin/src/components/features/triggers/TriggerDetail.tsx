import { useTriggerHistory } from '../../../facades/triggers/hooks'
import { useTranslation } from 'react-i18next'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { getBaseUrl } from '../../../lib/api-client'
import { deliverySourceWords, deliveryStatusSentence, runStatusSentence } from '../../../lib/status-sentences'
import { CopyField } from '../../shared/CopyField'
import { EmptyState } from '../../shared/EmptyState'
import { KeyValueList } from '../../shared/KeyValueList'
import { Row, RowList } from '../../shared/RowList'
import { Pill } from '../../primitives/Pill'
import { SectionLabel } from '../../primitives/SectionLabel'
import {
  formatTriggerDeliveryPayload,
  formatRelativeTime,
  formatTimestamp,
  formatTriggerTarget,
  getDeliveryStatusColor,
  getRollingStatusLabel,
  getScheduleSummary,
  getTriggerEventNames,
  type TriggerRegistryMaps,
} from './trigger-presentation'
import { useDocumentTriggerFacts } from './document-trigger-facts'
import { documentDeliveryLine } from './document-trigger-presentation'
import { useInternalEventFacts } from './internal-event-facts'
import { internalEventDeliveryLine } from './internal-event-presentation'
import { MachineAccessSection } from './MachineAccessSection'
import { useTicketTriggerFacts } from './ticket-trigger-facts'
import { ticketDeliveryLine } from '../ticket-work/ticket-work-presentation'

/**
 * What a ticket, document or internal event delivery decided and why, in
 * words, and which kind it is; null for every other trigger's payload.
 */
const deliveryLine = (payload: unknown): { kind: 'ticket' | 'document' | 'internal-event'; text: string } | null => {
  const ticket = ticketDeliveryLine(payload)
  if (ticket) return { kind: 'ticket', text: ticket }
  const document = documentDeliveryLine(payload)
  if (document) return { kind: 'document', text: document }
  const internalEvent = internalEventDeliveryLine(payload)
  return internalEvent ? { kind: 'internal-event', text: internalEvent } : null
}

/**
 * What a trigger *is*, on its own screen: its description, one definition list
 * of facts, its webhook endpoint where it has one, and what it has actually
 * delivered.
 *
 * It runs nothing. Running, pausing, reauthorizing, editing and deleting are
 * the screen's actions and live in `ScreenHeader`'s measured lane on
 * `TriggerDetailPage`, with the one health banner that offers the recovery
 * beside them — so no fact and no control is written twice.
 */

type TriggerDetailProps = {
  registry: TriggerRegistryMaps
  trigger: AgentTriggerRecord
}

export const TriggerDetail = ({ registry, trigger }: TriggerDetailProps) => {
  const { t } = useTranslation('triggers')
  const { data: history = [] } = useTriggerHistory(trigger.id, 8)
  const webhookBaseUrl = getBaseUrl() || window.location.origin.replace(/\/$/, '')
  const eventNames = getTriggerEventNames(trigger)
  const nextRunRelative = formatRelativeTime(trigger.nextRunAt)
  const ticketFacts = useTicketTriggerFacts(trigger, registry)
  const documentFacts = useDocumentTriggerFacts(trigger)
  const internalEventFacts = useInternalEventFacts(trigger)
  // A ticket, document or internal event trigger's facts say when it acts; it has no schedule.
  const acts = trigger.type === 'ticket_changed' || trigger.type === 'document_changed'
    || internalEventFacts.length > 0

  return (
    // `grid-cols-1` is a `minmax(0, 1fr)` column: an auto column grows to the
    // widest unbroken value (a webhook address), which pushed the page past a
    // phone's edge.
    <div className="grid max-w-3xl grid-cols-1 gap-5">
      {trigger.description ? (
        <p className="text-sm leading-6 text-[color:var(--tx2)]">{trigger.description}</p>
      ) : null}

      {/* Facts: one definition list, no repeated facts */}
      <KeyValueList
        items={[
          { label: t('facts.target'), value: formatTriggerTarget(trigger, registry) },
          ...(acts ? [] : [{ label: t('facts.schedule'), value: getScheduleSummary(trigger) }]),
          ...(trigger.status === 'active'
            && (trigger.nextRunAt || trigger.type === 'scheduled' || trigger.type === 'interval')
            ? [
                {
                  label: t('facts.nextRun'),
                  value: trigger.nextRunAt
                    ? `${formatTimestamp(trigger.nextRunAt)}${nextRunRelative ? ` · ${nextRunRelative}` : ''}`
                    : '—',
                },
              ]
            : []),
          { label: t('facts.lastFired'), value: formatTimestamp(trigger.lastFiredAt) },
          ...(eventNames.length > 0
            ? [{ label: t('facts.events'), value: eventNames.join(', ') }]
            : []),
          ...(getRollingStatusLabel(trigger)
            ? [{ label: t('facts.quietRuns'), value: getRollingStatusLabel(trigger) }]
            : []),
          ...ticketFacts,
          ...documentFacts,
          ...internalEventFacts,
        ]}
      />

      {/* A ticket trigger's work runs on machines only under its author's standing machine access. */}
      {trigger.type === 'ticket_changed' ? <MachineAccessSection deliveries={history} triggerId={trigger.id} /> : null}

      {trigger.type === 'webhook' ? (
        <section>
          <SectionLabel>{t('facts.webhookEndpoint')}</SectionLabel>
          <p className="mt-1 text-xs text-[color:var(--tx3)]">
            {t('facts.webhookDescription')}
          </p>
          <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-3">
            <CopyField label={t('facts.endpoint')} value={`${webhookBaseUrl}/api/v1/workflows/triggers/webhook`} />
            {trigger.webhookApiKey ? (
              <CopyField label={t('facts.apiKey')} value={trigger.webhookApiKey} />
            ) : (
              <div className="text-xs text-[color:var(--tx3)]">
                {t('facts.noApiKey')}
              </div>
            )}
          </div>
        </section>
      ) : null}

      <section>
        <SectionLabel>{t('facts.recentDeliveries')}</SectionLabel>
        {history.length === 0 ? (
          <EmptyState className="mt-3">
            {t('facts.noDeliveries')}
          </EmptyState>
        ) : (
          <RowList className="mt-3" label={t('facts.recentDeliveries')}>
            {history.map((delivery) => {
              // A ticket or document delivery says what it decided and why, in
              // words: a skip is exactly the answer to "I moved it (or saved
              // it) and nothing happened".
              const line = deliveryLine(delivery.payload)
              return (
                <Row
                  key={delivery.id}
                  leading={
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ background: getDeliveryStatusColor(delivery.status) }}
                    />
                  }
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      <span>{deliveryStatusSentence(delivery.status).label}</span>
                      <span className="font-normal text-xs text-[color:var(--tx3)]">
                        {deliverySourceWords(delivery.source)}
                      </span>
                      {/* The delivery reached a worker; whether the run then
                          succeeded is a different question, and the one the
                          owner is actually asking when a schedule looks broken. */}
                      {delivery.runStatus && delivery.runStatus !== 'completed' ? (
                        <Pill radius="chip" size="sm" tone={runStatusSentence(delivery.runStatus).tone} uppercase={false}>
                          {runStatusSentence(delivery.runStatus).label}
                        </Pill>
                      ) : null}
                    </span>
                  }
                  trailing={
                    <span className="text-xs tabular-nums text-[color:var(--tx3)]">
                      {formatTimestamp(delivery.createdAt)}
                    </span>
                  }
                >
                  {line ? (
                    <div className="mt-1 text-xs text-[color:var(--tx2)]" data-testid={`${line.kind}-delivery-line`}>
                      {line.text}
                    </div>
                  ) : null}
                  {delivery.errorMessage && !(line && delivery.status === 'skipped') ? (
                    <div className="mt-1 text-xs text-[var(--danger-text)]">
                      {delivery.errorMessage}
                    </div>
                  ) : null}
                  <details className="mt-2">
                    <summary className="cursor-pointer select-none text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)] hover:text-[color:var(--tx2)]">
                      {t('delivery.technicalDetails')}
                    </summary>
                    {delivery.runId ? (
                      <p className="mt-1 font-mono text-xs text-[color:var(--tx3)]">{t('delivery.run', { id: delivery.runId })}</p>
                    ) : null}
                    <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-5 text-[color:var(--tx2)]">
                      {formatTriggerDeliveryPayload(delivery.payload)}
                    </pre>
                  </details>
                </Row>
              )
            })}
          </RowList>
        )}
      </section>
    </div>
  )
}
