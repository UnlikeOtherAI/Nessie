import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useMutation } from '../../../providers/useContentMutation'
import { describeRepeatingSchedule } from '../../../lib/schedule-words'
import { Notice } from '../../primitives/Notice'
import { SwitchRow } from '../../shared/SwitchRow'

type Projection = {
  eligible: boolean; authorized: boolean; canWithdraw: boolean; expectedScope: string | null
  channel?: string; cadence?: { cron: string; timezone: string } | null
}

export function WeeklyProjectionPermission({ triggerId }: { triggerId: string }) {
  const api = useApiClient()
  const queries = useQueryClient()
  const { t } = useTranslation('triggers')
  const url = `/api/triggers/${triggerId}/weekly-projection`
  const key = ['triggers', triggerId, 'weekly-projection'] as const
  const query = useQuery({ queryKey: key, queryFn: () => api.get<Projection>(url) })
  const change = useMutation({ mutationFn: (input: { authorize: boolean; expectedScope: string }) => api.post(url, input),
    onSettled: () => queries.invalidateQueries({ queryKey: key }) })
  const state = query.data
  if (!state || !state.eligible && !state.canWithdraw) return null
  return <section className="grid gap-2">
    <SwitchRow label={t('weeklyProjection.label')} checked={state.canWithdraw}
      description={state.canWithdraw && !state.authorized ? t('weeklyProjection.stale')
        : t('weeklyProjection.description', { channel: state.channel, cron: state.cadence && describeRepeatingSchedule(state.cadence.cron),
          zone: state.cadence?.timezone })}
      disabled={!state.expectedScope || change.isPending || query.isFetching || query.isError}
      onChange={authorize => { if (state.expectedScope) change.mutate({ authorize, expectedScope: state.expectedScope }) }} />
    {change.isError && <Notice tone="danger" role="alert">{t('weeklyProjection.error')}</Notice>}
  </section>
}
