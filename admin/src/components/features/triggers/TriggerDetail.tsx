import { buildEntityPath, REPOSITORY_SIGNALS, readRepositorySource, repositoryVerified } from '@nessie/schemas'
import { WeeklyProjectionPermission } from './WeeklyProjectionPermission'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { isRepositorySetupChannel } from '../../../lib/repository-setup-channel'
import { getBaseUrl } from '../../../lib/api-client'
import { CopyField } from '../../shared/CopyField'
import { WebhookSecretControl } from './WebhookSecretControl'
import { KeyValueList } from '../../shared/KeyValueList'
import { SectionLabel } from '../../primitives/SectionLabel'
import {
  canRunTriggerNow,
  formatRelativeTime,
  formatTimestamp,
  getRollingStatusLabel,
  getScheduleSummary,
  getTriggerEventNames,
  isSentryTrigger,
  type TriggerRegistryMaps,
} from './trigger-presentation'
import { useDocumentTriggerFacts } from './document-trigger-facts'
import { TriggerTargetFact } from './TriggerTargetFact'
import { useInternalEventFacts } from './internal-event-facts'
import { EmailTriggerSourceSummary, useEmailTriggerFacts } from './EmailTriggerPresentation'
import { useArrivalWatchFacts } from './ArrivalWatchPresentation'
import { useTicketTriggerFacts } from './ticket-trigger-facts'
import { emailStateFromTrigger } from './email-trigger-form'
import { EmailTriggerReplyConsentSection } from './EmailTriggerReplyConsentSection'
import { PersonalAutomationPermission } from './PersonalAutomationPermission'
import { agentDisplayName } from '../../../facades/agents/agent-display-name'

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
  canManage?: boolean
  registry: TriggerRegistryMaps
  trigger: AgentTriggerRecord
}

export function useTriggerFacts({ canManage = false, registry, trigger }: TriggerDetailProps) {
  const { t } = useTranslation('triggers')
  const { t: agentText } = useTranslation('agents')
  const webhookBaseUrl = getBaseUrl() || window.location.origin.replace(/\/$/, '')
  const intake = trigger.config?.untrustedInput != null
  const sentryWebhook = trigger.type === 'webhook' && trigger.config?.sentry != null
  const signedWebhook = sentryWebhook || trigger.hasWebhookSigningSecret === true
  const eventNames = getTriggerEventNames(trigger)
  const nextRunRelative = formatRelativeTime(trigger.nextRunAt)
  const ticketFacts = useTicketTriggerFacts(trigger, registry)
  const documentFacts = useDocumentTriggerFacts(trigger)
  const emailFacts = useEmailTriggerFacts(trigger)
  const watchFacts = useArrivalWatchFacts(trigger)
  const internalEventFacts = useInternalEventFacts(trigger)
  const email = emailStateFromTrigger(trigger)
  const sentry = isSentryTrigger(trigger)
  const source = readRepositorySource(trigger.config)
  const ticketPath = source && buildEntityPath('ticket', { projectId: source.projectId, id: source.ticketId })
  const signals = (values: readonly (typeof REPOSITORY_SIGNALS)[number][]) =>
    values.map(signal => t(`repository.${signal}`)).join(', ') || '—'
  const teamFact = canManage && canRunTriggerNow(trigger) ? 'visibility.teamRunNowFact' : 'visibility.teamFact'
  const visibilityFact = intake ? 'intake.scope' : sentry ? 'visibility.sentryFact'
    : trigger.visibility === 'private' ? 'visibility.privateFact' : teamFact
  const agent = registry.agentsById.get(trigger.agentId ?? '')
  const agentName = agent ? agentDisplayName(agent, agentText) : trigger.agentName ?? ''
  const privateReplies = !email?.legacy && email?.replyBehavior === 'automatic'
    && agent?.agentKind === 'personal_assistant'
  // A ticket, document or internal event trigger's facts say when it acts; it has no schedule.
  const managedEndpoint = trigger.config?.managedClientsEndpointId
  const acts = trigger.privateManualStart || Boolean(trigger.config?.managedMailSource) || trigger.type === 'ticket_changed' || trigger.type === 'document_changed'
    || internalEventFacts.length > 0 || emailFacts.length > 0 || watchFacts.length > 0

  const facts = [
    // Whose access its runs have: why it can, or cannot, read something.
    ...(trigger.agentId && trigger.visibility
      ? [{ label: t('visibility.label'), value: t(visibilityFact) }]
      : []),
    ...(source ? [
      { label: t('repository.name'), value: source.host + '/' + source.repository + ' #' + source.pr + ' → ' + source.base },
      { label: t('repository.sender'), value: source.actor + ' · ' + t(repositoryVerified(source) ? 'repository.verified' : 'repository.waiting') },
      { label: t('repository.observed'), value: signals(source.observed) },
      { label: t('repository.poll'), value: signals(REPOSITORY_SIGNALS.filter(signal => !source.observed.includes(signal))) },
    ] : []),
    ...(acts || source ? [] : [{ label: t('facts.schedule'), value: getScheduleSummary(trigger) }]),
    ...(!trigger.done && trigger.status === 'active'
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
    ...(intake || trigger.privateManualStart || source ? [] : [{ label: t('facts.lastFired'), value: formatTimestamp(trigger.lastFiredAt) }]),
    ...(eventNames.length > 0 && emailFacts.length === 0 && watchFacts.length === 0
      ? [{ label: t('facts.events'), value: eventNames.join(', ') }]
      : []),
    ...(getRollingStatusLabel(trigger)
      ? [{ label: t('facts.quietRuns'), value: getRollingStatusLabel(trigger) }]
      : []),
    ...ticketFacts,
    ...documentFacts,
    ...internalEventFacts,
    ...emailFacts,
    ...watchFacts,
  ]
  return { t, facts, source, ticketPath, webhookBaseUrl, intake, signedWebhook, sentryWebhook,
    managedEndpoint, agentName, privateReplies }
}

export const TriggerDetail = ({ canManage = false, registry, trigger }: TriggerDetailProps) => {
  const { t, facts, source, ticketPath, webhookBaseUrl, intake, signedWebhook, sentryWebhook,
    managedEndpoint, agentName, privateReplies } = useTriggerFacts({ canManage, registry, trigger })
  return (
    // `grid-cols-1` is a `minmax(0, 1fr)` column: an auto column grows to the
    // widest unbroken value (a webhook address), which pushed the page past a
    // phone's edge.
    <div className="grid max-w-3xl grid-cols-1 gap-5">
      {trigger.description ? (
        <p className="text-sm leading-6 text-[color:var(--tx2)]">{trigger.description}</p>
      ) : null}

      {trigger.type === 'scheduled' ? (
        <PersonalAutomationPermission agentId={trigger.agentId ?? null} key={trigger.id} triggerId={trigger.id}
          {...(agentName ? { agentName } : {})} />
      ) : null}

      {trigger.type === 'scheduled' && trigger.visibility === 'private' ? (
        <WeeklyProjectionPermission triggerId={trigger.id} />
      ) : null}

      {/* Facts: one definition list, no repeated facts */}
      <KeyValueList
        items={[
          { label: t('facts.target'), value: <TriggerTargetFact registry={registry} trigger={trigger} /> },
          ...facts,
        ]}
      />


      {typeof managedEndpoint === 'string' ? (
        <Link className="w-fit text-sm underline" to={`/comms/accounts/${encodeURIComponent(managedEndpoint)}`}>
          {t('emailReceived.managedInClients')}
        </Link>
      ) : null}
      <EmailTriggerSourceSummary agentName={agentName} trigger={trigger} />
      {privateReplies ? <EmailTriggerReplyConsentSection agentName={agentName} trigger={trigger} /> : null}
      {source ? <div className="grid gap-2 text-sm text-[color:var(--tx2)]">
        {source.needsRepair ? <p>{t('repository.needsRepair')}</p> : null}
        <p>{t('repository.coverage')}</p>
        <p>{t('repository.limit')}</p>
        {ticketPath ? <Link className="admin-link" to={ticketPath}>{t('repository.ticket')}</Link> : null}
        {canManage && trigger.targetChannelId && trigger.agentId
          && isRepositorySetupChannel(registry.channelsById.get(trigger.targetChannelId)) ? <Link className="admin-link"
          to={'/channels/' + trigger.targetChannelId + '?repositorySetup=' + trigger.agentId}>
          {t('repository.repair')}
        </Link> : null}
      </div> : trigger.type === 'webhook' ? (
        <section>
          <SectionLabel>{t('facts.webhookEndpoint')}</SectionLabel>
          {sentryWebhook || !signedWebhook ? <p className="mt-1 text-xs text-[color:var(--tx3)]">
            {t(intake ? 'intake.name' : sentryWebhook ? 'sentry.setup' : 'facts.webhookDescription')}
          </p> : null}
          <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-3">
            <CopyField label={t(sentryWebhook ? 'sentry.endpoint' : 'facts.endpoint')}
              value={`${webhookBaseUrl}/api/${intake ? '' : 'v1/workflows/'}triggers/${signedWebhook ? `${trigger.id}/` : ''}webhook`} />
            {signedWebhook || !canManage ? null : (
              <WebhookSecretControl hasSecret={trigger.hasWebhookApiKey === true} key={trigger.id}
                triggerId={trigger.id} />
            )}
          </div>
        </section>
      ) : null}

    </div>
  )
}
