import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { cancelFailureCopy } from './deep-water-text'
import { deepWaterTeamStatus, openResearchSentence } from './deep-water-team-copy'
import { ResearchReadinessUnread } from './ResearchReadinessScreen'
import { useOpenResearch, useTeamResearch } from './useTeamResearch'

/**
 * DeepWater for this team, on its `/admin/apps/deep-water` hero (nessie.md §7.7
 * doorways; amendments N8.5, N9): where it stands, and for a team owner the
 * changes there are to make — turn it on, turn it off, or update it to the
 * current research tools (a team that needs updating can also be turned off
 * without updating it first). A change an open research would break is refused
 * naming that research by who started it and where it stands (never its
 * question), with Cancel beside it, so the owner is never sent to ask an agent
 * to do it. The readiness screen behind the composer's Research button sends
 * owners here. A verdict that could not be read says so, with Try again,
 * rather than offering to turn on a team that may already be on.
 */

export const DeepWaterTeamControls = () => {
  const model = useTeamResearch()
  const { readiness } = model
  if (model.unread) {
    return readiness.isError ? (
      <div className="flex max-w-2xl flex-col gap-3" data-testid="deep-water-team-controls">
        <ResearchReadinessUnread onRetry={readiness.retry} />
      </div>
    ) : null
  }
  const { t, state, teamEnabled, controls, change, setEnabled, confirmingOff,
    setConfirmingOff, failure, conflict } = model
  return (
    <div className="flex max-w-2xl flex-col gap-3" data-state={state} data-testid="deep-water-team-controls">
      <p className="text-sm text-[color:var(--tx2)]">
        {deepWaterTeamStatus(state, teamEnabled, readiness.viewerIsOrganizationAdmin)}
      </p>
      {controls.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {controls.map((control) => (
            <button
              className={`admin-button ${control === 'turn_off' ? 'admin-button-secondary' : 'admin-button-primary'}`}
              data-control={control}
              data-testid="deep-water-team-control"
              disabled={setEnabled.isPending}
              key={control}
              onClick={() => (control === 'turn_off' ? setConfirmingOff(true) : change(true))}
              type="button"
            >
              {setEnabled.isPending && setEnabled.variables === true && control !== 'turn_off'
                ? t('team.working')
                : t(`team.control.${control === 'turn_off' ? 'turnOff' : control === 'turn_on' ? 'turnOn' : 'update'}`)}
            </button>
          ))}
        </div>
      ) : null}
      {failure?.kind === 'message' ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">{failure.message}</p>
      ) : null}
      {conflict && <OpenResearch {...conflict} key={conflict.run.id} />}
      <ConfirmDialog
        body={(
          <p>
            {t('team.turnOffBody')}
          </p>
        )}
        confirmLabel={setEnabled.isPending ? t('team.turningOff') : t('team.control.turnOff')}
        destructive
        onCancel={() => {
          if (!setEnabled.isPending) setConfirmingOff(false)
        }}
        onConfirm={() => change(false)}
        open={confirmingOff}
        pending={setEnabled.isPending}
        title={t('team.turnOffTitle')}
      />
    </div>
  )
}

/**
 * The research that stopped the change, and an owner's Cancel for it — offered
 * on the verdict's cancel standing (`viewerCanChangeTeam`, owners and admins,
 * amendments N8.5). The cancel is the owner's own action (amendments-fable
 * F3). The API accepts it before DeepWater has stopped the research, so the
 * block stays, saying the research is stopping, until it has. An owner who may
 * read the research watches it here (its view is refreshed by the realtime
 * update): they see it stop, and a cancel that did not go through comes back
 * with its reason and Cancel offered again. One who may not read it learns
 * only from trying the change again, and is offered Cancel again then.
 */
const OpenResearch = (props: Parameters<typeof useOpenResearch>[0]) => {
  const { run } = props
  const { t, requester, standing, offerCancel, view, cancelRun, cancel, error } = useOpenResearch(props)
  return (
    <div
      className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--sep)] p-3"
      data-standing={standing}
      data-testid="deep-water-open-research"
      role={standing === 'stopped' ? 'status' : 'alert'}
    >
      <p className="text-sm text-[color:var(--tx)]">
        {openResearchSentence(run, requester?.named ? requester.name : null, standing)}
      </p>
      {standing === 'cancel_failed' && view?.cancelFailure ? (
        <p className="text-sm text-[color:var(--danger-text)]" data-testid="deep-water-cancel-failure">
          {cancelFailureCopy(view.cancelFailure.code)}
        </p>
      ) : null}
      {offerCancel ? (
        <div>
          <button
            className="admin-button admin-button-secondary admin-button-danger admin-button-compact"
            disabled={cancel.isPending}
            onClick={cancelRun}
            type="button"
          >
            {cancel.isPending ? t('team.cancelling') : standing === 'can_cancel' ? t('team.cancel') : t('team.cancelAgain')}
          </button>
        </div>
      ) : null}
      {error ? <p className="text-xs text-[color:var(--danger-text)]">{error}</p> : null}
    </div>
  )
}
