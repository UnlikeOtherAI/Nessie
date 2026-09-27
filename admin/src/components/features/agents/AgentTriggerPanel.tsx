import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import {
  useAgentTriggerActivity,
  useAgentTriggers,
  useFireTrigger,
  usePauseTrigger,
  useResumeTrigger,
  useTriggerHistory,
} from '../../../facades/triggers/hooks'
import type {
  AgentRecord,
  AgentTriggerActivityRecord,
  AgentTriggerDeliveryRecord,
  AgentTriggerRecord,
} from '../../../lib/api-client'
import { Pill } from '../../primitives/Pill'
import { SectionLabel } from '../../primitives/SectionLabel'
import { EmptyState } from '../../shared/EmptyState'
import { useIsOwner } from '../../../facades/auth/hooks'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { TriggerRunState } from '../triggers/TriggerRunState'
import { findTriggerActivity, groupTriggers } from '../triggers/trigger-groups'
import {
  TRIGGER_TYPE_ICONS,
  canRunTriggerNow,
  formatTimestamp,
  getScheduleSummary,
  getTriggerHealthMessage,
  getTriggerTone,
} from '../triggers/trigger-presentation'

const triggerStatusKey = (status: AgentTriggerRecord['status']): string => {
  switch (status) {
    case 'active': return 'triggerStatus.active'
    case 'paused': return 'triggerStatus.paused'
    case 'error': return 'triggerStatus.error'
    case 'needs_reauthorization': return 'triggerStatus.needs_reauthorization'
  }
}

const deliveryStatusKey = (status: AgentTriggerDeliveryRecord['status']): string => {
  switch (status) {
    case 'delivered': return 'deliveryStatus.delivered'
    case 'failed': return 'deliveryStatus.failed'
    case 'pending': return 'deliveryStatus.pending'
    default: return 'deliveryStatus.pending'
  }
}

type AgentTriggerPanelProps = {
  agent: AgentRecord
  /**
   * What this surface calls a trigger. The agent page says "Triggers" beside
   * the rest of its configuration vocabulary; a conversation's Triggers tab
   * says the same. One component, one label — the prop exists so a surface
   * with different words does not fork the panel.
   */
  title?: string
}

const TriggerRow = ({
  activity,
  onFire,
  onPause,
  onResume,
  trigger,
}: {
  activity: AgentTriggerActivityRecord | undefined
  onFire: (trigger: AgentTriggerRecord) => void
  onPause: (triggerId: string) => void
  onResume: (triggerId: string) => void
  trigger: AgentTriggerRecord
}) => {
  const { t } = useTranslation('agents')
  const { data: history = [] } = useTriggerHistory(trigger.id, 3)
  const healthMessage =
    trigger.status === 'error' || trigger.status === 'needs_reauthorization'
      ? getTriggerHealthMessage(trigger)
      : null

  return (
    <div className="admin-card p-4" data-testid="agent-trigger-row">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-[var(--overlay-weak)] text-[color:var(--tx2)]">
            <FontAwesomeIcon className="h-3.5 w-3.5" icon={TRIGGER_TYPE_ICONS[trigger.type]} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                className="truncate font-semibold text-[var(--tx)] hover:underline"
                to={triggerUrl(trigger.id)}
              >
                {trigger.name ?? trigger.type}
              </Link>
              <Pill tone={getTriggerTone(trigger.status)}>{t(triggerStatusKey(trigger.status))}</Pill>
              {/* Configuration state and run state are two different answers —
                  a paused trigger can still have a run finishing — so they are
                  two chips, never one merged word. */}
              <TriggerRunState activity={activity} />
            </div>
            <div className="mt-1 text-sm text-[color:var(--tx2)]">
              {trigger.description ?? getScheduleSummary(trigger)}
            </div>
            {healthMessage ? (
              <div className="mt-2 text-sm text-[color:var(--danger-text)]" role="status">
                {healthMessage}
              </div>
            ) : null}
            <div className="mt-2 grid gap-1 text-xs text-[color:var(--tx3)]">
              <div>{getScheduleSummary(trigger)}</div>
              {trigger.status === 'active' ? (
                <div>{t('triggers.nextRun', { time: formatTimestamp(trigger.nextRunAt) })}</div>
              ) : null}
              <div>{t('triggers.lastFired', { time: formatTimestamp(trigger.lastFiredAt) })}</div>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 gap-2">
          {canRunTriggerNow(trigger) ? (
            <button
              className="admin-button admin-button-secondary"
              onClick={() => onFire(trigger)}
              type="button"
            >
              {t('triggers.runNow')}
            </button>
          ) : null}
          {trigger.status === 'paused' || trigger.status === 'error' ? (
            <button
              className="admin-button admin-button-primary"
              onClick={() => onResume(trigger.id)}
              type="button"
            >
              {t('triggers.resume')}
            </button>
          ) : trigger.status === 'active' ? (
            <button
              className="admin-button admin-button-secondary"
              onClick={() => onPause(trigger.id)}
              type="button"
            >
              {t('triggers.pause')}
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-4">
        <SectionLabel>{t('triggers.recentDeliveries')}</SectionLabel>
        <div className="mt-2 grid gap-2">
          {history.length === 0 ? (
            <div className="text-sm text-[color:var(--tx3)]">{t('triggers.noDeliveries')}</div>
          ) : (
            history.map((delivery) => (
              <div
                key={delivery.id}
                className="rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] px-3 py-2"
              >
                <div className="flex items-center justify-between gap-3">
                  <Pill tone={delivery.status === 'failed' ? 'danger' : 'muted'}>
                    {t(deliveryStatusKey(delivery.status))}
                  </Pill>
                  <span className="text-xs text-[color:var(--tx3)]">
                    {formatTimestamp(delivery.createdAt)}
                  </span>
                </div>
                <div className="mt-1 text-xs text-[color:var(--tx2)]">
                  {delivery.source ?? t('triggers.manual')}
                  {delivery.runId ? ` · ${t('triggers.run', { runId: delivery.runId.slice(0, 8) })}` : ''}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

export const AgentTriggerPanel = ({ agent, title }: AgentTriggerPanelProps) => {
  const { t } = useTranslation('agents')
  useTranslation('triggers')
  const sectionTitle = title ?? t('triggers.title')
  const navigate = useNavigate()
  const isOwner = useIsOwner()
  const { data: triggers = [] } = useAgentTriggers(agent.id, isOwner)
  const { data: activity = [] } = useAgentTriggerActivity(agent.id, isOwner)
  const pause = usePauseTrigger()
  const resume = useResumeTrigger()
  const fire = useFireTrigger()

  if (!isOwner) {
    return (
      <section className="admin-card p-4">
        <SectionLabel>{sectionTitle}</SectionLabel>
        <div className="mt-3 text-sm text-[color:var(--tx3)]">{t('triggers.ownerAccessRequired')}</div>
      </section>
    )
  }

  const groups = groupTriggers(triggers)

  return (
    <section className="grid gap-6" data-testid="agent-trigger-panel">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[color:var(--sep)] pb-3">
        <div>
          <SectionLabel>{sectionTitle}</SectionLabel>
          <div className="mt-1 text-sm text-[color:var(--tx2)]">
            {t('triggers.description')}
          </div>
        </div>
        {/* The doorway, present whether or not this agent already has
            triggers: "add another" is as ordinary an intent as "add the
            first", and a control that appears only in an empty state is one a
            person has to empty the list to find again. It carries the agent,
            so the Schedules and triggers page opens its create form already pointed here
            rather than at a list to hunt through. */}
        <div className="flex items-center gap-3">
          <span className="text-xs text-[color:var(--tx3)]">{t('triggers.configuredCount', { count: triggers.length })}</span>
          <button
            className="admin-button admin-button-primary"
            data-testid="agent-trigger-create"
            onClick={() =>
              void navigate(`/admin/automations?create=${encodeURIComponent(agent.id)}`)}
            type="button"
          >
            {t('triggers.new')}
          </button>
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState>
          {t('triggers.empty', { name: agent.name })}
        </EmptyState>
      ) : (
        groups.map((group) => (
          <div className="grid gap-3" data-testid={`trigger-group-${group.key}`} key={group.key}>
            <div>
              <SectionLabel>{t(`triggers.groups.${group.key}.title`)}</SectionLabel>
              <p className="mt-1 text-xs text-[color:var(--tx3)]">
                {t(`triggers.groups.${group.key}.description`)}
              </p>
            </div>
            {group.triggers.map((trigger) => (
              <TriggerRow
                activity={findTriggerActivity(activity, trigger.id)}
                key={trigger.id}
                onFire={(selectedTrigger) =>
                  fire.mutate({
                    triggerId: selectedTrigger.id,
                    prompt: `Run ${agent.name} from the trigger control panel.`,
                    payload: { agentId: agent.id, triggerType: selectedTrigger.type },
                  })}
                onPause={(triggerId) => pause.mutate(triggerId)}
                onResume={(triggerId) => resume.mutate(triggerId)}
                trigger={trigger}
              />
            ))}
          </div>
        ))
      )}
    </section>
  )
}
