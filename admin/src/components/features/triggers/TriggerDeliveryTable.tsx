import { UntrustedInputDelivery } from './UntrustedInputDelivery'
import { RepositoryFeedbackHistorySchema } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { AgentTriggerDeliveryRecord } from '../../../lib/api-client'
import type { PagedList } from '../../../facades/pagination/usePagedList'
import { deliverySourceWords, deliveryStatusSentence, runStatusSentence } from '../../../lib/status-sentences'
import { DataTable } from '../../shared/DataTable'
import { QueryState } from '../../shared/QueryState'
import { Section } from '../../shared/PageBody'
import { Pill } from '../../primitives/Pill'
import { formatTimestamp } from './trigger-presentation'
import { documentDeliveryLine } from './document-trigger-presentation'
import { internalEventDeliveryLine } from './internal-event-presentation'
import { z } from 'zod'
import { ticketDeliveryLine } from '../ticket-work/ticket-work-presentation'

const feedbackStatuses = z.enum(['observed', 'partial', 'unmatched'])

const deliveryLine = (payload: unknown) => {
  const ticket = ticketDeliveryLine(payload)
  if (ticket) return { kind: 'ticket', text: ticket }
  const document = documentDeliveryLine(payload)
  if (document) return { kind: 'document', text: document }
  const event = internalEventDeliveryLine(payload)
  return event ? { kind: 'internal-event', text: event } : null
}

export function deliverySummary(delivery: AgentTriggerDeliveryRecord) {
  const line = deliveryLine(delivery.payload)
  const feedback = RepositoryFeedbackHistorySchema.safeParse(delivery.payload)
  const hint = delivery.payload && typeof delivery.payload === 'object' && 'feedbackStatus' in delivery.payload
    ? feedbackStatuses.safeParse(delivery.payload.feedbackStatus).data : undefined
  const status = feedback.data?.status ?? hint
  return { line, feedback, status }
}

export const TriggerDeliveryTable = ({ history }: { history: PagedList<AgentTriggerDeliveryRecord> }) => {
  const { t } = useTranslation('triggers')
  return <Section title={t('facts.recentDeliveries')}>
    <QueryState query={history.query} isEmpty={false} errorLabel={t('detail.loadFailed')} loadingLabel={t('detail.loading')}>
      {() => <DataTable expandable={false} label={t('facts.recentDeliveries')} layout="fixed"
        rows={history.items} rowKey={(row) => row.id} emptyRow={t('facts.noDeliveries')} columns={[
          { key: 'result', header: t('delivery.result'), render: (delivery) => {
            if (delivery.source === 'untrusted') return <UntrustedInputDelivery delivery={delivery} />
            const { line, feedback, status } = deliverySummary(delivery)
            return <div className="grid gap-1 break-words">
              <div className="flex flex-wrap items-center gap-2">
                {status === 'partial' || status === 'unverified' ? null : <Pill radius="chip" size="sm"
                  tone={deliveryStatusSentence(delivery.status).tone} uppercase={false}>
                  {deliveryStatusSentence(delivery.status).label}
                </Pill>}
                {delivery.runStatus && delivery.runStatus !== 'completed' ?
                  <Pill radius="chip" size="sm" tone={runStatusSentence(delivery.runStatus).tone} uppercase={false}>
                    {runStatusSentence(delivery.runStatus).label}
                  </Pill> : null}
              </div>
              <span className="text-xs text-[color:var(--tx3)]">
                {delivery.source === 'repository-feedback' ? t('repository.name') : deliverySourceWords(delivery.source)}
              </span>
              {status ? <p className="text-xs text-[color:var(--tx2)]" data-testid="repository-feedback-delivery">
                {feedback.data?.number ? `#${feedback.data.number} · ` : null}{t(`repository.feedback.${status}`)}
              </p> : null}
              {line ? <p className="text-xs text-[color:var(--tx2)]" data-testid={`${line.kind}-delivery-line`}>{line.text}</p> : null}
              {delivery.errorMessage && !(line && delivery.status === 'skipped') ?
                <p className="text-xs text-[var(--danger-text)]">{delivery.errorMessage}</p> : null}
              <time className="text-xs tabular-nums text-[color:var(--tx3)] sm:hidden" dateTime={delivery.createdAt}>
                {formatTimestamp(delivery.createdAt)}
              </time>
            </div>
          } },
          { key: 'createdAt', header: t('delivery.when'), width: '13rem', secondary: true,
            render: (delivery) => <time className="tabular-nums" dateTime={delivery.createdAt}>
              {formatTimestamp(delivery.createdAt)}</time> },
        ]} />}
    </QueryState>
  </Section>
}
