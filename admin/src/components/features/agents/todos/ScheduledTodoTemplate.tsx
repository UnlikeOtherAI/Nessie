import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { Link } from 'react-router-dom'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../../../../lib/api-client'
import { useCreateAgentTrigger } from '../../../../facades/triggers/hooks'
import { triggerUrl } from '../../../../facades/alerts/trigger-url'

type ScheduledTodoTemplateProps = {
  agent: AgentRecord
  channels: ChannelRecord[]
  templateId: string
  trigger?: AgentTriggerRecord
}

/** A deliberately small schedule authoring surface over the existing trigger route. */
export const ScheduledTodoTemplate = ({
  agent,
  channels,
  templateId,
  trigger,
}: ScheduledTodoTemplateProps) => {
  const { t } = useTranslation(['agents', 'triggers'])
  const [open, setOpen] = useState(false)

  if (trigger) {
    return (
      <Link
        className="text-xs text-[color:var(--accent)] hover:underline"
        to={triggerUrl(trigger.id)}
      >
        {trigger.status === 'error' || trigger.status === 'needs_reauthorization'
          ? t('todos.scheduleNeedsRepair', { status: t(`triggerStatus.${trigger.status}`, { ns: 'agents' }) })
          : t('todos.scheduleRepeats', { name: trigger.name ?? t('todos.schedule', { ns: 'agents' }), status: t(`triggerStatus.${trigger.status}`, { ns: 'agents' }) })}
      </Link>
    )
  }

  if (!open) {
    return (
      <button className="admin-button admin-button-secondary" onClick={() => setOpen(true)} type="button">
        {t('todos.repeatSchedule')}
      </button>
    )
  }

  return (
    <ScheduledTodoTemplateForm
      agent={agent}
      channels={channels}
      onCancel={() => setOpen(false)}
      templateId={templateId}
    />
  )
}

type ScheduledTodoTemplateFormProps = Omit<ScheduledTodoTemplateProps, 'trigger'> & {
  onCancel: () => void
}

const ScheduledTodoTemplateForm = ({
  agent,
  channels,
  onCancel,
  templateId,
}: ScheduledTodoTemplateFormProps) => {
  const { t } = useTranslation('agents')
  const createTrigger = useCreateAgentTrigger()
  const [channelId, setChannelId] = useState(agent.channelIds[0] ?? '')
  const [error, setError] = useState<string | null>(null)
  const [intervalHours, setIntervalHours] = useState('24')
  const boundChannels = channels.filter((channel) => agent.channelIds.includes(channel.id))

  const create = async () => {
    const hours = Number(intervalHours)
    if (!channelId || !Number.isFinite(hours) || hours <= 0) return
    setError(null)
    try {
      await createTrigger.mutateAsync({
        agentId: agent.id,
        config: { interval_minutes: Math.round(hours * 60), todoTemplateId: templateId },
        description: t('todos.scheduledTriggerDescription'),
        name: t('todos.scheduledTriggerName', { count: hours }),
        targetChannelId: channelId,
        type: 'interval',
      })
      onCancel()
    } catch (createError) {
      setError(formErrorMessage(createError, t('todos.scheduleCreateFailed')))
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border border-[color:var(--sep)] p-2">
      <label className="grid gap-1 text-xs text-[color:var(--tx2)]">
        {t('todos.scheduleChannel')}
        <select className="admin-input admin-input-compact" onChange={(event) => setChannelId(event.target.value)} value={channelId}>
          {boundChannels.map((channel) => <option key={channel.id} value={channel.id}>{channel.label}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-[color:var(--tx2)]">
        {t('todos.scheduleEveryHours')}
        <input className="admin-input admin-input-compact w-24" min="1" onChange={(event) => setIntervalHours(event.target.value)} type="number" value={intervalHours} />
      </label>
      <button className="admin-button admin-button-primary" disabled={!channelId || createTrigger.isPending} onClick={() => void create()} type="button">
        {createTrigger.isPending ? t('todos.scheduling') : t('todos.schedule')}
      </button>
      <button className="admin-button admin-button-secondary" onClick={onCancel} type="button">{t('todos.editor.cancel')}</button>
      {error ? <p className="basis-full text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}
