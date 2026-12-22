import { useArchiveConfirmation } from './useArchiveConfirmation'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { Notice } from '../../primitives/Notice'

type TeamDangerProps = {
  teamId: string
  teamName: string
  onArchive: (requestId: string) => Promise<void>
}

/** A team switch retires every open confirmation, error and pending request. */
export const TeamDangerSection = (props: TeamDangerProps) => <TeamDangerAction key={props.teamId} {...props} />

/** Both confirmations belong to this exact team; only the second submits. */
const TeamDangerAction = ({ teamName, onArchive }: TeamDangerProps) => {
  const { t } = useTranslation('settings')
  const { step, pending, failed, close, begin, advance } = useArchiveConfirmation(onArchive)

  return <>
    <SettingsGroup title={t('danger.deleteTeam')} description={t('danger.description', { team: teamName })}>
      <p className="px-4 py-3 text-sm text-[color:var(--tx2)]">{t('danger.sharedScope')}</p>
      <SettingsRow title={teamName} description={t('danger.retention')}>
        <button className="admin-button admin-button-danger" data-testid="team-danger-delete" type="button"
          onClick={begin}>
          {t('danger.deleteTeam')}
        </button>
      </SettingsRow>
    </SettingsGroup>
    {/* `followUp`: a double-click on the first Yes must not also press the second Yes. */}
    <ConfirmDialog key={step} open={step > 0} title={t(step === 1 ? 'danger.firstTitle' : 'danger.finalTitle')}
      body={<div className="space-y-4">
        <p>{t(step === 1 ? 'danger.firstBody' : 'danger.finalBody', { team: teamName })}</p>
        {step === 2 ? <p>{t('danger.sharedScope')}</p> : null}
        {failed ? <Notice tone="danger" role="alert">{t('danger.failed', { team: teamName })}</Notice> : null}
      </div>}
      cancelLabel={t('danger.keepTeam')}
      confirmLabel={t(pending ? 'danger.stopping' : failed ? 'danger.retry'
        : step === 1 ? 'danger.firstConfirm' : 'danger.finalConfirm')}
      destructive pending={pending} followUp={step === 2} stackActionsOnPhone
      onCancel={close}
      onConfirm={advance} />
  </>
}
