import { Dialog } from '../../shared/Dialog'
import { useTranslation } from 'react-i18next'
import { CheckAccess } from './CheckAccess'

/**
 * Check access as a dialog, for a doorway that has no room for it inline —
 * an agent's Access tab opens it with the agent chosen and asks which
 * account. The same component an account's page renders inline.
 */
export const CheckAccessDialog = ({
  agentId,
  onClose,
  open,
}: {
  agentId: string
  onClose: () => void
  open: boolean
}) => {
  const { t } = useTranslation('settingsConnections')
  return (
  <Dialog
    description={t('accountsPresentation.checkDescription')}
    onClose={onClose}
    open={open}
    size="lg"
    title={t('accountsPresentation.checkTitle')}
  >
    <div className="p-4">{open ? <CheckAccess agentId={agentId} /> : null}</div>
  </Dialog>
  )
}
