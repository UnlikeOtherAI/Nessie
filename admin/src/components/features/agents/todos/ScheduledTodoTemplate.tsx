import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { Link } from 'react-router-dom'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../../../../lib/api-client'
import { useAgentTriggers, useCreateAgentTrigger } from '../../../../facades/triggers/hooks'
import { triggerUrl } from '../../../../facades/alerts/trigger-url'
import { triggerStateSentence } from '../../../../lib/status-sentences'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'

type ScheduledTodoTemplateProps = {
  agent: AgentRecord
  channels: ChannelRecord[]
  templateId: string
}

/** An unread schedule must never be mistaken for an invitation to create another one. */
export const ScheduledTodoTemplate = (props: ScheduledTodoTemplateProps) => {
  const { t } = useTranslation('triggers')
  const triggers = useAgentTriggers(props.agent.id)
  return (
    <QueryState className="py-2" query={triggers} loadingLabel={t('detail.loading')} errorLabel={t('detail.loadFailed')}>
      {() => <ScheduleChoice {...props} refreshing={triggers.isFetching}
        trigger={triggers.data?.find((trigger) => trigger.config.todoTemplateId === props.templateId)} />}
    </QueryState>
  )
}

const ScheduleChoice = ({
  agent,
  channels,
  refreshing,
  templateId,
  trigger,
}: ScheduledTodoTemplateProps & { refreshing: boolean; trigger?: AgentTriggerRecord }) => {
  const { t } = useTranslation('agents')
  const [open, setOpen] = useState(false)

  if (trigger) {
    return (
      <Link
        className="text-xs text-[color:var(--accent)] hover:underline"
        to={triggerUrl(trigger.id)}
      >
        {trigger.status === 'error' || trigger.status === 'needs_reauthorization'
          ? t('todos.scheduleNeedsRepair', { status: t(`triggerStatus.${trigger.status}`, { ns: 'agents' }) })
          : t('todos.scheduleRepeats', { name: trigger.name ?? t('todos.schedule', { ns: 'agents' }), status: trigger.done ? triggerStateSentence(trigger).label : t(`triggerStatus.${trigger.status}`, { ns: 'agents' }) })}
      </Link>
    )
  }

  if (!open) {
    return (
      <button className="admin-button admin-button-secondary" disabled={refreshing} onClick={() => setOpen(true)} type="button">
        {t('todos.repeatSchedule')}
      </button>
    )
  }

  return (
    <ScheduledTodoTemplateForm
      agent={agent}
      channels={channels}
      onCancel={() => setOpen(false)}
      refreshing={refreshing}
      templateId={templateId}
    />
  )
}

type ScheduledTodoTemplateFormProps = ScheduledTodoTemplateProps & {
  onCancel: () => void
  refreshing: boolean
}

const ScheduledTodoTemplateForm = ({
  agent,
  channels,
  onCancel,
  refreshing,
  templateId,
}: ScheduledTodoTemplateFormProps) => {
  const { t } = useTranslation('agents')
  const createTrigger = useCreateAgentTrigger()
  const [selected, setSelected] = useState('')
  const channelId = (channels.find((channel) => channel.id === selected) ?? channels[0])?.id
  const [error, setError] = useState<string | null>(null)
  const [intervalHours, setIntervalHours] = useState('24')
  const [hoursError, setHoursError] = useState(false)

  const create = async () => {
    if (!channelId || refreshing || createTrigger.isPending) return
    setError(null)
    const hours = Number(intervalHours)
    const minutes = Math.round(hours * 60)
    if (!Number.isFinite(hours) || hours >= 100_000 || minutes < 1) {
      setHoursError(true)
      return
    }
    try {
      await createTrigger.mutateAsync({
        agentId: agent.id,
        config: { interval_minutes: minutes, todoTemplateId: templateId },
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
    <div className="grid min-w-0 gap-3 border-t border-[color:var(--sep)] pt-3 sm:flex sm:flex-wrap sm:items-end sm:gap-2">
      {channelId ? <>
        <FormField className="min-w-0" label={t('todos.scheduleChannel')}>
          <Select className="w-full min-w-0 max-w-full sm:w-auto" size="compact" disabled={createTrigger.isPending}
            onChange={(event) => { setSelected(event.target.value); setError(null) }} value={channelId}>
            {channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.label}</option>)}
          </Select>
        </FormField>
        <FormField className="min-w-0" label={t('todos.scheduleEveryHours')} required
          error={hoursError ? t('todos.scheduleHoursError') : undefined}>
          <Input className="w-full min-w-0 sm:w-24" disabled={createTrigger.isPending} size="compact" step="any"
            onChange={(event) => { setIntervalHours(event.target.value); setHoursError(false); setError(null) }}
            type="number" value={intervalHours} />
        </FormField>
      </> : <p className="text-sm text-[color:var(--tx2)]">{t('todos.instances.noChannel')}</p>}
      <div className="flex flex-wrap gap-2">
        <button className="admin-button admin-button-primary" disabled={!channelId || refreshing || createTrigger.isPending} onClick={() => void create()} type="button">
          {createTrigger.isPending ? t('todos.scheduling') : t('todos.createSchedule')}
        </button>
        <button className="admin-button admin-button-secondary" disabled={createTrigger.isPending} onClick={onCancel} type="button">{t('todos.editor.cancel')}</button>
      </div>
      {error ? <p className="basis-full text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}
