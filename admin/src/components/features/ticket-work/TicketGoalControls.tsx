import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useActivateTicketGoal, useGoalView } from '../../../facades/outcome-jobs/goal-hooks'
import { QueryState } from '../../shared/QueryState'
import { GoalControls } from '../channels/GoalControls'

export const TicketGoalControls = ({ id, enabled, canEdit }: { id: string; enabled: boolean; canEdit: boolean }) => {
  const { t } = useTranslation('specialistTeams')
  const { t: common } = useTranslation('common')
  const goal = useGoalView({ kind: 'ticket_work', id }, enabled)
  const activate = useActivateTicketGoal(id)
  if (enabled) return <QueryState query={goal} className="py-1"
    loadingLabel={common('loading')} errorLabel={t('goal.loadFailed')}>
    {() => goal.data ? <GoalControls goal={canEdit ? goal.data : {
      ...goal.data, canPause: false, canResume: false, canStop: false,
    }} /> : null}
  </QueryState>
  if (!canEdit) return null
  return <div>
    <button type="button" disabled={activate.isPending}
      className="text-xs font-semibold text-[color:var(--lnk)]" onClick={() => activate.mutate()}>
      {t('goal.runTicket')}
    </button>
    {activate.isError ? <p role="alert" className="text-xs text-[color:var(--danger-text)]">
      {formErrorMessage(activate.error, t('goal.failed'))}
    </p> : null}
  </div>
}
