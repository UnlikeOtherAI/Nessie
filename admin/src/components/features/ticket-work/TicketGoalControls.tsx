import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { GoalView } from '@nessie/schemas'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useMutation } from '../../../providers/useContentMutation'
import { outcomeJobKeys } from '../../../facades/outcome-jobs/keys'
import { taskKeys } from '../../../facades/tasks/keys'
import { GoalControls } from '../channels/GoalControls'
import { formErrorMessage } from '../../../facades/forms/form-errors'

export const TicketGoalControls = ({ id, enabled, canEdit }: { id: string; enabled: boolean; canEdit: boolean }) => {
  const api = useApiClient()
  const cache = useQueryClient()
  const { t } = useTranslation('specialistTeams')
  const [failure, setFailure] = useState<string | null>(null)
  const goal = useQuery({ queryKey: outcomeJobKeys.goal('ticket_work', id), enabled,
    queryFn: () => api.get<GoalView>(`/api/goals/ticket_work/${id}`) })
  const activate = useMutation({ mutationFn: () => api.post<GoalView>(`/api/goals/ticket_work/${id}/activate`),
    onSuccess: () => { void cache.invalidateQueries({ queryKey: taskKeys.all })
      void cache.invalidateQueries({ queryKey: outcomeJobKeys.all }) },
    onError: (error) => setFailure(formErrorMessage(error, t('goal.failed'))) })
  return <div>
    {enabled && goal.data ? <GoalControls goal={canEdit ? goal.data : {
      ...goal.data, canPause: false, canResume: false, canStop: false,
    }} /> : canEdit && !enabled ? <button type="button" disabled={activate.isPending}
      className="text-xs font-semibold text-[color:var(--lnk)]" onClick={() => activate.mutate()}>
      {t('goal.runTicket')}</button> : null}
    {failure ? <p role="alert" className="text-xs text-[color:var(--danger-text)]">{failure}</p> : null}
  </div>
}
