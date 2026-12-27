import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../shared/ConfirmDialog'

type RevokeProgramConfirmProps = {
  onCancel: () => void
  onConfirm: () => void
  /** The program about to lose its access, or null when nothing is being asked. */
  program: { label: string } | null
}

/** The question asked before a paired program's access ends, wherever Revoke is pressed. */
export const RevokeProgramConfirm = ({ onCancel, onConfirm, program }: RevokeProgramConfirmProps) => {
  const { t } = useTranslation('settings')
  return (
    <ConfirmDialog
      body={t('pairedAgents.revokeBody')}
      cancelLabel={t('common.cancel')}
      confirmLabel={t('pairedAgents.revoke')}
      destructive
      onCancel={onCancel}
      onConfirm={onConfirm}
      open={program !== null}
      title={t('pairedAgents.revokeTitle', { name: program?.label ?? '' })}
    />
  )
}
