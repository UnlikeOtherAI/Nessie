import type { ReactNode } from 'react'
import { QueryState } from '../../shared/QueryState'
import { SectionLabel } from '../../primitives/SectionLabel'
import { useTranslation } from 'react-i18next'
import {
  type Projection, useChangeWeeklyProjection, useOwnedWeeklyTasks, useWeeklyProjection,
} from '../../../facades/triggers/weekly-projection'
import { describeRepeatingSchedule } from '../../../lib/schedule-words'
import { Notice } from '../../primitives/Notice'
import { SwitchRow } from '../../shared/SwitchRow'

export function OwnedWeeklyTaskPermissions({ agentId, empty }: { agentId: string; empty: ReactNode }) {
  const { t } = useTranslation('triggers')
  const tasks = useOwnedWeeklyTasks(agentId)
  return <QueryState query={tasks} errorLabel={t('detail.loadFailed')} loadingLabel={t('detail.loading')}>
    {() => tasks.data?.length ? tasks.data.map(task =>
      <WeeklyPermissionSwitch key={task.id} triggerId={task.id} agentId={agentId}
        state={task} busy={tasks.isFetching} />) : empty}
  </QueryState>
}

export function WeeklyProjectionPermission({ triggerId }: { triggerId: string }) {
  const query = useWeeklyProjection(triggerId)
  return query.data ? <WeeklyPermissionSwitch triggerId={triggerId} state={query.data}
    busy={query.isFetching || query.isError} /> : null
}

function WeeklyPermissionSwitch({ triggerId, agentId, state, busy }: {
  triggerId: string; agentId?: string; state: Projection; busy: boolean
}) {
  const { t } = useTranslation('triggers')
  const change = useChangeWeeklyProjection(triggerId, agentId)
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
