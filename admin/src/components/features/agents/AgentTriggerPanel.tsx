import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  useAgentTriggerActivity,
  useAgentTriggers,
  useFireTrigger,
  usePauseTrigger,
  useReauthorizeTrigger,
  useResumeTrigger,
  useTriggerHistory,
} from '../../../facades/triggers/hooks'
import type {
  AgentRecord,
  AgentTriggerActivityRecord,
  AgentTriggerRecord,
} from '../../../lib/api-client'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { deliveryStatusSentence, triggerStatusSentence } from '../../../lib/status-sentences'
import { Pill } from '../../primitives/Pill'
import { SectionLabel } from '../../primitives/SectionLabel'
import { EmptyState } from '../../shared/EmptyState'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { TriggerEditorDialog } from '../triggers/TriggerEditorDialog'
import { TriggerRunState } from '../triggers/TriggerRunState'
import { findTriggerActivity, groupTriggers } from '../triggers/trigger-groups'
import {
  TRIGGER_TYPE_ICONS,
  canRunTriggerNow,
  formatTimestamp,
  getScheduleSummary,
  getTriggerHealthMessage,
} from '../triggers/trigger-presentation'
import { useChannels } from '../../../facades/channels/hooks'
import { useTriggerRegistry } from '../triggers/useTriggersPageState'
import { agentDisplayName } from './agent-display-name'
import { useDashboardTriggers } from '../../../facades/dashboards/conversation'
import { useClientsEmailTriggerSources } from '../../../facades/triggers/email-trigger-setup'
import { ClientsEmailTriggerSourceRow } from '../triggers/ClientsEmailTriggerSourceRow'
import { EmailTriggerSourceSummary } from '../triggers/EmailTriggerPresentation'
import { isEmailReceivedTrigger } from '../triggers/email-trigger-form'
import { QueryState } from '../../shared/QueryState'

type AgentTriggerPanelProps = {
  dashboardId?: string
  agent: AgentRecord
  /**
   * The conversation this panel sits in, if any: a new trigger posts there
   * unless the person picks another of the agent's channels.
   */
  channelId?: string
  threadId?: string
  /**
   * What this surface calls the list. The agent page's Schedule tab and a
   * conversation's Triggers tab both render this one panel; the prop exists so
   * a surface with different words does not fork it.
   */
  title?: string
}

type RowActions = {
  onEdit: (trigger: AgentTriggerRecord) => void
  onFire: (trigger: AgentTriggerRecord) => void
  onPause: (triggerId: string) => void
  onReauthorize: (triggerId: string) => void
  onResume: (triggerId: string) => void
}

const RecentDeliveries = ({ triggerId }: { triggerId: string }) => {
  const { t } = useTranslation('agents')
  const { data: history = [] } = useTriggerHistory(triggerId, 3)
  if (history.length === 0) {
    return <p className="text-xs text-[color:var(--tx3)]">{t('triggers.notRunYet')}</p>
  }
  return (
    <ul className="grid gap-1 text-xs text-[color:var(--tx3)]">
      {history.map((delivery) => (
        <li className="flex flex-wrap items-center gap-2" key={delivery.id}>
          <Pill size="sm" tone={deliveryStatusSentence(delivery.status).tone} uppercase={false}>
            {t(`deliveryStatus.${delivery.status}`)}
          </Pill>
          <span>{formatTimestamp(delivery.createdAt)}</span>
        </li>
      ))}
    </ul>
  )
}

const TriggerRow = ({
  activity,
  actions,
  agentName,
  trigger,
  readOnly = false,
}: {
  activity: AgentTriggerActivityRecord | undefined
  actions: RowActions
  agentName: string
  trigger: AgentTriggerRecord
  readOnly?: boolean
}) => {
  const { t } = useTranslation('agents')
  const status = triggerStatusSentence(trigger.status)
  const healthMessage =
    trigger.status === 'error' || trigger.status === 'needs_reauthorization'
      ? getTriggerHealthMessage(trigger)
      : null

  return (
    <li className="grid gap-3 py-4" data-testid="agent-trigger-row">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <FontAwesomeIcon
            className="mt-1 h-3.5 w-3.5 flex-shrink-0 text-[color:var(--tx3)]"
            icon={TRIGGER_TYPE_ICONS[trigger.type]}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {readOnly && !isEmailReceivedTrigger(trigger) ? <span className="truncate font-semibold text-[var(--tx)]">
                {trigger.name ?? getScheduleSummary(trigger)}
              </span> : <Link
                className="truncate font-semibold text-[var(--tx)] hover:underline"
                to={triggerUrl(trigger.id)}
              >
                {trigger.name ?? getScheduleSummary(trigger)}
              </Link>}
              <Pill title={t(`triggerStatus.${trigger.status}`)} tone={status.tone} uppercase={false}>
                {t(`triggerStatus.${trigger.status}`)}
              </Pill>
              {/* Configuration state and run state are two different answers —
                  a trigger turned off can still have a run finishing — so they
                  are two chips, never one merged word. */}
              <TriggerRunState activity={activity} />
            </div>
            <p className="mt-1 text-sm text-[color:var(--tx2)]">
              {readOnly && typeof trigger.config?.prompt === 'string'
                ? trigger.config.prompt : trigger.description ?? getScheduleSummary(trigger)}
            </p>
            {readOnly ? <p className="mt-1 text-xs text-[color:var(--tx3)]">
              {getScheduleSummary(trigger)}
            </p> : null}
            <EmailTriggerSourceSummary agentName={agentName} trigger={trigger} />
            {healthMessage ? (
              <p className="mt-1 text-sm text-[color:var(--danger-text)]" role="status">{healthMessage}</p>
            ) : null}
            <p className="mt-1 text-xs text-[color:var(--tx3)]">
              {trigger.status === 'active'
                ? `${t('triggers.nextRun', { time: formatTimestamp(trigger.nextRunAt) })} · `
                : ''}
              {t('triggers.lastRun', { time: formatTimestamp(trigger.lastFiredAt) })}
            </p>
          </div>
        </div>
        {!readOnly ? <div className="flex shrink-0 flex-wrap gap-2">
          {canRunTriggerNow(trigger) ? (
            <button className="admin-button admin-button-secondary" onClick={() => actions.onFire(trigger)} type="button">
              {t('triggers.runNow')}
            </button>
          ) : null}
          {trigger.status === 'needs_reauthorization' ? (
            <button className="admin-button admin-button-primary" onClick={() => actions.onReauthorize(trigger.id)} type="button">
              {t('triggers.reauthorize')}
            </button>
          ) : trigger.status === 'paused' || trigger.status === 'error' ? (
            <button className="admin-button admin-button-primary" onClick={() => actions.onResume(trigger.id)} type="button">
              {t('triggers.resume')}
            </button>
          ) : trigger.status === 'active' ? (
            <button className="admin-button admin-button-secondary" onClick={() => actions.onPause(trigger.id)} type="button">
              {t('triggers.pause')}
            </button>
          ) : null}
          <button className="admin-button admin-button-secondary" onClick={() => actions.onEdit(trigger)} type="button">
            {t('triggers.edit')}
          </button>
        </div> : null}
      </div>
      {!readOnly ? <div className="pl-7">
        <SectionLabel size="sm">{t('triggers.recentDeliveries')}</SectionLabel>
        <div className="mt-1"><RecentDeliveries triggerId={trigger.id} /></div>
      </div> : null}
    </li>
  )
}

/**
 * Everything that wakes one agent — schedules, intervals, board columns,
 * document watches, webhooks, events — with the controls a person runs them
 * by. The agent page's Schedule tab and a conversation's Triggers tab are this
 * one panel; the full trigger page stays one link away for its deliveries and
 * machine access.
 *
 * Creating and editing open the editor here, over the panel, locked to this
 * agent — the agent is where the person came from, so the editor offers no
 * other — on a draft of its own, so the Automations page's unsent create is
 * never replaced by one begun here.
 *
 * The trigger routes are an organisation owner's (reads included), so anybody
 * else is told who manages them rather than shown an empty list. On the
 * Personal Assistant, in its own conversation, the routes answer only the
 * reader's own triggers: each runs as its author and posts there.
 */
export const AgentTriggerPanel = ({ agent, channelId, threadId, dashboardId, title }: AgentTriggerPanelProps) => {
  const { t } = useTranslation('agents')
  const { t: emailText } = useTranslation('triggers')
  const { t: dashboardText } = useTranslation('dashboards')
  const displayName = agentDisplayName(agent, t)
  const panelTitle = title ?? t('triggers.title')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const agentTriggerQuery = useAgentTriggers(agent.id, (isOrganizationAdmin || agent.agentKind === 'personal_assistant') && !dashboardId)
  const agentTriggers = agentTriggerQuery.data ?? []
  const sources = useClientsEmailTriggerSources(agent.id, isOrganizationAdmin && !dashboardId
    && agent.agentKind !== 'personal_assistant')
  const dashboardTriggers = useDashboardTriggers(dashboardId)
  const triggers = dashboardId ? dashboardTriggers.data ?? []
    : threadId ? agentTriggers.filter(trigger => trigger.targetThreadId === threadId) : agentTriggers
  const { data: activity = [] } = useAgentTriggerActivity(agent.id,
    (isOrganizationAdmin || agent.agentKind === 'personal_assistant') && !dashboardId)
  const pause = usePauseTrigger()
  const resume = useResumeTrigger()
  const reauthorize = useReauthorizeTrigger()
  const fire = useFireTrigger()
  const [editor, setEditor] = useState<{ trigger?: AgentTriggerRecord; email?: boolean } | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  if (!isOrganizationAdmin && !dashboardId && agent.agentKind !== 'personal_assistant') {
    return (
      <section className="grid gap-2" data-testid="agent-trigger-panel">
        <SectionLabel>{panelTitle}</SectionLabel>
        <p className="text-sm text-[color:var(--tx2)]">
          {t('triggers.ownerCanSee', { name: displayName })}
        </p>
      </section>
    )
  }
  if (dashboardId && (dashboardTriggers.isLoading || dashboardTriggers.isError)) {
    return <QueryState query={dashboardTriggers} errorLabel={dashboardText('designer.scheduleError')}
      loadingLabel={dashboardText('designer.scheduleLoading')}>{() => null}</QueryState>
  }

  if (!dashboardId && (agentTriggerQuery.isLoading || agentTriggerQuery.isError
    || sources.isLoading || sources.isError)) {
    return <QueryState query={agentTriggerQuery.isLoading || agentTriggerQuery.isError ? agentTriggerQuery : sources}
      errorLabel={emailText('emailReceived.loadError')} loadingLabel={emailText('emailReceived.loading')}>{() => null}</QueryState>
  }
  const onError = (key: string) => (error: unknown) => setActionError(formErrorMessage(error, t(key)))
  const actions: RowActions = {
    onEdit: (trigger) => setEditor({ trigger }),
    onFire: (trigger) => {
      setActionError(null)
      fire.mutate({
        payload: { agentId: agent.id, triggerType: trigger.type },
        prompt: t('triggers.runPrompt', { name: displayName }),
        triggerId: trigger.id,
      }, { onError: onError('triggers.fireFailed') })
    },
    onPause: (triggerId) => {
      setActionError(null)
      pause.mutate(triggerId, { onError: onError('triggers.pauseFailed') })
    },
    onReauthorize: (triggerId) => {
      setActionError(null)
      reauthorize.mutate({ triggerId }, { onError: onError('triggers.reauthorizeFailed') })
    },
    onResume: (triggerId) => {
      setActionError(null)
      resume.mutate(triggerId, { onError: onError('triggers.resumeFailed') })
    },
  }
  const groups = groupTriggers(triggers)
  const emailSources = dashboardId ? [] : sources.data ?? []
  if (emailSources.length && !groups.some(group => group.key === 'event')) {
    groups.splice(groups[0]?.key === 'time' ? 1 : 0, 0, { key: 'event', triggers: [] })
  }

  return (
    <section className="grid gap-6" data-testid="agent-trigger-panel">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[color:var(--sep)] pb-3">
        <div>
          <SectionLabel>{panelTitle}</SectionLabel>
          {/* The Personal Assistant's triggers are each their author's own, and act as them. */}
          <p className="mt-1 text-sm text-[color:var(--tx2)]">
            {dashboardId ? dashboardText('designer.schedules') : t(agent.agentKind === 'personal_assistant' ? 'triggers.personalDescription' : 'triggers.descriptionFor', {
              name: displayName,
            })}
          </p>
          {/* The same list in Automations, narrowed to this agent, beside every other kind. */}
          {!dashboardId ? <Link
            className="mt-1 inline-block text-sm text-[color:var(--lnk)] underline-offset-2 hover:underline"
            data-testid="agent-trigger-automations"
            to={`/admin/automations?agent=${encodeURIComponent(agent.id)}`}
          >
            {t('triggers.seeAutomations')}
          </Link> : null}
        </div>
        {/* Present whether or not there are any: "add another" is as ordinary
            an intent as "add the first". */}
        {!dashboardId ? <button
          className="admin-button admin-button-primary"
          data-testid="agent-trigger-create"
          disabled={agent.agentKind === 'personal_assistant' && Boolean(channelId) && !threadId}
          onClick={() => setEditor(!isOrganizationAdmin ? { email: true } : {})}
          type="button"
        >
          {!isOrganizationAdmin ? emailText('emailReceived.label') : t('triggers.new')}
        </button> : null}
      </div>
      {actionError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{actionError}</p> : null}

      {groups.length === 0 ? (
        <EmptyState>{t('triggers.empty', { name: displayName })}</EmptyState>
      ) : (
        groups.map((group) => (
          <div className="grid gap-1" data-testid={`trigger-group-${group.key}`} key={group.key}>
            <SectionLabel>{t(`triggers.groups.${group.key}.title`)}</SectionLabel>
            <p className="text-xs text-[color:var(--tx3)]">{t(`triggers.groups.${group.key}.description`)}</p>
            <ul className="grid divide-y divide-[color:var(--sep)]">
              {group.key === 'event' ? emailSources.map(source => <ClientsEmailTriggerSourceRow
                key={source.endpointId} source={source} />) : null}
              {group.triggers.map((trigger) => (
                <TriggerRow
                  actions={actions}
                  activity={findTriggerActivity(activity, trigger.id)}
                  agentName={displayName}
                  key={trigger.id}
                  trigger={trigger}
                  readOnly={Boolean(dashboardId) || !isOrganizationAdmin}
                />
              ))}
            </ul>
          </div>
        ))
      )}

      {editor ? <AgentScheduleEditor agent={agent} channelId={channelId} threadId={threadId}
        trigger={editor.trigger} email={editor.email}
        onClose={() => setEditor(null)} /> : null}
    </section>
  )
}

const AgentScheduleEditor = ({ agent, channelId, threadId, trigger, email, onClose }: {
  agent: AgentRecord
  channelId?: string
  threadId?: string
  trigger?: AgentTriggerRecord
  email?: boolean
  onClose: () => void
}) => {
  const registry = useTriggerRegistry()
  const { t: triggerText } = useTranslation('triggers')
  const { t: commonText } = useTranslation('common')
  const channels = useChannels()
  // Do not seed a draft from the registry's temporary empty channel list:
  // target reconciliation would erase this conversation before its read finishes.
  if (channels.isLoading || channels.isError) return <QueryState query={channels}
    errorLabel={triggerText('emailReceived.loadError')} loadingLabel={commonText('loading')}>{() => null}</QueryState>
  return <TriggerEditorDialog
        agents={[agent, ...registry.agents.filter(candidate => candidate.id !== agent.id)]}
        channels={registry.channels}
        defaultTarget={{ agentId: agent.id, targetChannelId: channelId, targetThreadId: threadId, targetKind: 'agent',
          ...(email ? { prefill: { triggerType: 'event' as const, emailOnly: true } } : {}) }}
        draftId={email ? `agent:${agent.id}:email:${channelId}:${threadId}`
          : threadId ? `agent:${agent.id}:thread:${threadId}` : `agent:${agent.id}`}
        lockTarget
        onClose={onClose}
        onSaved={onClose}
        open
        {...(trigger ? { trigger } : {})}
        workflowInstallations={registry.workflowInstallations}
        workflowTemplates={registry.workflowTemplates}
      />
}
