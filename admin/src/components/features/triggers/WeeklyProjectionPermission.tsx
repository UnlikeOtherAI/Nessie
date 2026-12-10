import { useTranslation } from 'react-i18next'
import { useWeeklyProjection } from '../../../facades/triggers/weekly-projection'
import { describeRepeatingSchedule } from '../../../lib/schedule-words'
import { Notice } from '../../primitives/Notice'
import { SwitchRow } from '../../shared/SwitchRow'

export function WeeklyProjectionPermission({ triggerId }: { triggerId: string }) {
  const { t } = useTranslation('triggers')
  const { query, change } = useWeeklyProjection(triggerId)
  const state = query.data
  if (!state) return null
  const showSwitch = state.eligible || state.canWithdraw
  if (!showSwitch && !change.isError) return null
  const updatePermission = (authorize: boolean) => {
    if (state.expectedScope) change.mutate({ authorize, expectedScope: state.expectedScope })
  }
  return <section className="grid gap-2">
    {showSwitch && <SwitchRow label={t('weeklyProjection.label')} checked={state.canWithdraw}
      description={state.canWithdraw && !state.authorized ? t('weeklyProjection.stale')
        : t('weeklyProjection.description', { channel: state.channel,
          cron: state.cadence && describeRepeatingSchedule(state.cadence.cron),
          zone: state.cadence?.timezone })}
      disabled={!state.expectedScope || change.isPending || query.isFetching || query.isError}
      onChange={updatePermission} />}
    {change.isError && <Notice tone="danger" role="alert">{t('weeklyProjection.error')}</Notice>}
  </section>
}
