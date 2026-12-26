import { useTranslation } from 'react-i18next'
import type { AgentModelOption } from '../../../../lib/api-client'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'

/** Before a team agent answers everyone on its owner's own Codex plan, the owner says yes to exactly that. */
export const OwnPlanDialog = ({ onCancel, onConfirm, option }: {
  onCancel: () => void
  onConfirm: (option: AgentModelOption) => void
  /** The model waiting for the answer; nothing is open without one. */
  option: AgentModelOption | null
}) => {
  const { t } = useTranslation('settingsConnections')
  return (
    <ConfirmDialog
      body={t('localInference.teamShare.ownBody', { computer: option?.localComputerLabel ?? '' })}
      cancelLabel={t('localInference.teamShare.cancel')}
      confirmLabel={t('localInference.teamShare.ownConfirm')}
      onCancel={onCancel}
      onConfirm={() => { if (option) onConfirm(option) }}
      open={option !== null}
      stackActionsOnPhone
      title={t('localInference.teamShare.ownTitle')}
    />
  )
}
