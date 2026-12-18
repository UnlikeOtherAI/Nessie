import { readRepositorySource, repositoryVerified } from '@nessie/schemas'
import { ChannelActionButton } from '../../shared/interface/ChannelActionButton'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import type { AgentTriggerActivityRecord, AgentTriggerRecord } from '../../../lib/api-client'
import { triggerStateSentence } from '../../../lib/status-sentences'
import { Icon } from '../../primitives/icons'
import { Pill } from '../../primitives/Pill'
import { EmailTriggerSourceSummary } from '../triggers/EmailTriggerPresentation'
import { TriggerRunState } from '../triggers/TriggerRunState'
import { TriggerVisibilityPill } from '../triggers/TriggerVisibilityField'
import { isEmailReceivedTrigger } from '../triggers/email-trigger-form'
import {
  TRIGGER_TYPE_ICON_NAMES,
  canRunTriggerNow,
  formatTimestamp,
  getScheduleSummary,
  getTriggerHealthMessage,
  isArrivalWatch,
  isSettledArrivalWatch,
  managedTriggerNameKey,
} from '../triggers/trigger-presentation'

export type AgentTriggerRowActions = {
  onEdit: (trigger: AgentTriggerRecord) => void
  onFire: (trigger: AgentTriggerRecord) => void
  onPause: (triggerId: string) => void
  onReauthorize: (triggerId: string) => void
  onResume: (triggerId: string) => void
}

const buttonClass = 'admin-button admin-button-secondary'

/**
 * One live trigger: what it is, when it runs, whether it is running or has
 * stopped, and the controls that change that. Its deliveries are on its own
 * page, one click on its name away, so the row does not repeat them.
 *
 * No control here is primary. Each acts on one row among several; a filled
 * button on every row had the tab shouting a dozen equal instructions.
 */
export const AgentTriggerRow = ({
  activity,
  actions,
  agentName,
  trigger,
  readOnly = false,
  opensPage = false,
  marksPrivate = false,
}: {
  activity: AgentTriggerActivityRecord | undefined
  actions: AgentTriggerRowActions
  agentName: string
  trigger: AgentTriggerRecord
  readOnly?: boolean
  /**
   * A read-only row whose reader may still open the trigger's page: the
   * person of a DM with the agent, reading what they set up there.
   */
  opensPage?: boolean
  /**
   * On a shared agent a private trigger sits among the team's, and says so.
   * On the Personal Assistant or a private agent every trigger is private, and
   * a chip on each row would say nothing.
   */
  marksPrivate?: boolean
}) => {
  const { t } = useTranslation('agents')
  const { t: triggerText } = useTranslation('triggers')
  const state = triggerStateSentence(trigger)
  const summary = getScheduleSummary(trigger)
  const managedName = managedTriggerNameKey(trigger)
  const title = managedName ? triggerText(managedName) : trigger.name ?? summary
  const stoppedTicketTrigger = trigger.type === 'ticket_changed' && (!trigger.enabled || trigger.status !== 'active')
  const healthMessage =
    trigger.status === 'error' || trigger.status === 'needs_reauthorization' || trigger.scheduledFailures?.lastError
      ? getTriggerHealthMessage(trigger)
      : null
  // Its page holds its deliveries; a reader who may open it gets the link.
  const linked = !readOnly || opensPage || isEmailReceivedTrigger(trigger) || isArrivalWatch(trigger)
  // What it does, in the words it was given: its description, or for somebody
  // who cannot change it, the instruction itself.
  const detail = readOnly && typeof trigger.config?.prompt === 'string'
    ? trigger.config.prompt
    : trigger.description
  const source = readRepositorySource(trigger.config)
  const times = [
    trigger.status === 'active' && trigger.nextRunAt
      ? t('triggers.nextRun', { time: formatTimestamp(trigger.nextRunAt) })
      : null,
    trigger.lastFiredAt
      ? t('triggers.lastRun', { time: formatTimestamp(trigger.lastFiredAt) })
      : trigger.watchState ? null : t('triggers.notRunYet'),
  ].filter(Boolean).join(' · ')

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 py-4" data-testid="agent-trigger-row">
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        <Icon
          className={`mt-1 ${stoppedTicketTrigger ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx3)]'}`}
          name={stoppedTicketTrigger ? 'x' : TRIGGER_TYPE_ICON_NAMES[trigger.type]}
          size="sm"
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {!linked ? (
              <span className="min-w-0 break-words font-semibold text-[var(--tx)]">{title}</span>
            ) : (
              <Link
                className="min-w-0 break-words font-semibold text-[var(--tx)] hover:underline"
                to={triggerUrl(trigger.id)}
              >
                {title}
              </Link>
            )}
            <Pill title={state.sentence} tone={state.tone} uppercase={false}>{state.label}</Pill>
            {trigger.scheduledFailures?.count
              ? <span>{triggerText('circuit.count', { count: trigger.scheduledFailures.count })}</span> : null}
            {marksPrivate ? <TriggerVisibilityPill visibility={trigger.visibility} /> : null}
            {/* Configuration state and run state are two different answers —
                a trigger turned off can still have a run finishing — so they
                are two chips, never one merged word. */}
            <TriggerRunState activity={activity} />
          </div>
          {!managedName && summary !== title ? <p className="mt-1 text-sm text-[color:var(--tx2)]">{summary}</p> : null}
          {detail ? <p className="mt-1 break-words text-sm text-[color:var(--tx2)]">{detail}</p> : null}
          <EmailTriggerSourceSummary agentName={agentName} trigger={trigger} />
          {healthMessage ? (
            <p className="mt-1 text-sm text-[color:var(--danger-text)]" role="status">{healthMessage}</p>
          ) : null}
          {source ? null : <p className="mt-1 text-xs text-[color:var(--tx3)]">{times}</p>}
        </div>
      </div>
      {!readOnly && !trigger.config?.managedMailSource ? (
        <div className="flex shrink-0 flex-wrap gap-2">
          {canRunTriggerNow(trigger) ? (
            <ChannelActionButton className={buttonClass} onClick={() => actions.onFire(trigger)} type="button">
              {triggerText('detail.runNow')}
            </ChannelActionButton>
          ) : null}
          {source && !repositoryVerified(source) || isSettledArrivalWatch(trigger) ? null
            : trigger.status === 'needs_reauthorization' ? (
            <ChannelActionButton className={buttonClass} onClick={() => actions.onReauthorize(trigger.id)} type="button">
              {t('triggers.reauthorize')}
            </ChannelActionButton>
          ) : trigger.status === 'paused' || trigger.status === 'error' ? (
            <ChannelActionButton className={buttonClass} onClick={() => actions.onResume(trigger.id)} type="button">
              {t('triggers.resume')}
            </ChannelActionButton>
          ) : trigger.status === 'active' ? (
            <ChannelActionButton className={buttonClass} onClick={() => actions.onPause(trigger.id)} type="button">
              {t('triggers.pause')}
            </ChannelActionButton>
          ) : null}
          {source || isArrivalWatch(trigger) ? null
            : <ChannelActionButton className={buttonClass} onClick={() => actions.onEdit(trigger)} type="button">
            {t('triggers.edit')}
          </ChannelActionButton>}
        </div>
      ) : null}
    </li>
  )
}
