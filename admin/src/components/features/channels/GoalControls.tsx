import { useTranslation } from 'react-i18next'
import type { GoalView } from '@nessie/schemas'
import { useGoalControl } from '../../../facades/outcome-jobs/goal-hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'

export const GoalControls = ({ goal, projectedReceipt = false, rootRunId }: {
  goal: GoalView
  projectedReceipt?: boolean
  rootRunId?: string | null
}) => {
  const { t } = useTranslation('specialistTeams')
  const { busy, failure, press } = useGoalControl(goal, rootRunId)
  return <div className="grid gap-2 border-t border-[color:var(--sep)] pt-3" data-testid="goal-controls">
    {goal.owner.kind === 'ticket_work' ? <p className="text-sm">{goal.objective}</p> : null}
    <p className="text-xs font-medium">{t(`goal.state.${goal.state}`)}</p>
    {goal.blocker ? <p className="text-xs text-[color:var(--tx2)]">{goal.blocker}</p> : null}
    <ul className="list-inside list-disc text-xs">{goal.criteria.map((criterion) =>
      <li key={criterion.id}>{criterion.requirement}</li>)}</ul>
    <div className="flex flex-wrap gap-2">
      {!projectedReceipt && goal.canPause ? <button className="admin-button admin-button-secondary admin-button-compact"
        disabled={busy} type="button" onClick={() => press('pause')}>{t('goal.pause')}</button> : null}
      {!projectedReceipt && goal.canResume ? <button className="admin-button admin-button-secondary admin-button-compact"
        disabled={busy} type="button" onClick={() => press('resume')}>{t('goal.resume')}</button> : null}
      {!projectedReceipt && goal.canStop ? <button className="admin-button admin-button-secondary admin-button-compact"
        disabled={busy} type="button" onClick={() => press('stop')}>{t('goal.stop')}</button> : null}
    </div>
    {goal.owner.kind === 'outcome_job' && !projectedReceipt && goal.canStop && goal.criteria.length
      ? <p className="text-xs text-[color:var(--tx2)]">
      {t('goal.amendHint')}</p> : null}
    {failure && !projectedReceipt ? <p role="alert" className="text-xs text-[color:var(--danger-text)]">
      {formErrorMessage(failure, t('goal.failed'))}
    </p> : null}
  </div>
}
