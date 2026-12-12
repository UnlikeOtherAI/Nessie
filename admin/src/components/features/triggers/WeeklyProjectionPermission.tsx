import { useState, type ReactNode } from 'react'
import { QueryState } from '../../shared/QueryState'
import { SectionLabel } from '../../primitives/SectionLabel'
import { useTranslation } from 'react-i18next'
import {
  type Projection, useChangeWeeklyProjection, useOwnedWeeklyTasks, useWeeklyProjection,
} from '../../../facades/triggers/weekly-projection'
import { describeRepeatingSchedule } from '../../../lib/schedule-words'
import { Notice } from '../../primitives/Notice'
import { SwitchRow } from '../../shared/SwitchRow'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'

export function OwnedWeeklyTaskPermissions({ agentId, empty }: { agentId: string; empty: ReactNode }) {
  const { t } = useTranslation('triggers')
  const tasks = useOwnedWeeklyTasks(agentId)
  const { generation } = useTeamContentContext()
  return <QueryState query={tasks} errorLabel={t('detail.loadFailed')} loadingLabel={t('detail.loading')}>
    {() => <OwnedWeeklyPermissionRows key={`${generation}:${agentId}`} agentId={agentId}
      tasks={tasks.data ?? []} busy={tasks.isFetching} empty={empty} />}
  </QueryState>
}

function OwnedWeeklyPermissionRows({ agentId, tasks, busy, empty }: {
  agentId: string; tasks: (Projection & { id: string })[]; busy: boolean; empty: ReactNode
}) {
  const { t } = useTranslation('triggers')
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  function recordResult(id: string, wasRejected: boolean) {
    setFailed(previous => {
      if (previous.has(id) === wasRejected) return previous
      const next = new Set(previous)
      if (wasRejected) next.add(id)
      else next.delete(id)
      return next
    })
  }
  const removedTaskFailed = Array.from(failed).some(id => !tasks.some(task => task.id === id))
  return <>
    {tasks.length ? tasks.map(task =>
      <WeeklyPermissionSwitch key={task.id} triggerId={task.id} agentId={agentId}
        state={task} busy={busy} onResult={wasRejected => recordResult(task.id, wasRejected)} />) : empty}
    {removedTaskFailed && <Notice tone="danger" role="alert">{t('weeklyProjection.error')}</Notice>}
  </>
}

export function WeeklyProjectionPermission({ triggerId }: { triggerId: string }) {
  const query = useWeeklyProjection(triggerId)
  return query.data ? <WeeklyPermissionSwitch triggerId={triggerId} state={query.data}
    busy={query.isFetching || query.isError} /> : null
}

function WeeklyPermissionSwitch({ triggerId, agentId, state, busy, onResult }: {
  triggerId: string; agentId?: string; state: Projection; busy: boolean; onResult?: (wasRejected: boolean) => void
}) {
  const { t } = useTranslation('triggers')
  const change = useChangeWeeklyProjection(triggerId, agentId, onResult)
  const showSwitch = state.eligible || state.canWithdraw
  if (!showSwitch && !change.isError) return null
  const updatePermission = (authorize: boolean) => {
    if (state.expectedScope) change.mutate({ authorize, expectedScope: state.expectedScope })
  }
  return <section aria-label={agentId && state.taskName || undefined} className="grid gap-2">
    {agentId && state.taskName && <SectionLabel as="h2">{state.taskName}</SectionLabel>}
    {showSwitch && <SwitchRow label={t('weeklyProjection.label')} checked={state.canWithdraw}
      description={state.canWithdraw && !state.authorized ? t('weeklyProjection.stale')
        : t('weeklyProjection.description', { channel: state.channel,
          cron: state.cadence && describeRepeatingSchedule(state.cadence.cron),
          zone: state.cadence?.timezone })}
      disabled={!state.expectedScope || change.isPending || busy}
      onChange={updatePermission} />}
    {change.isError && <Notice tone="danger" role="alert">{t('weeklyProjection.error')}</Notice>}
  </section>
}
