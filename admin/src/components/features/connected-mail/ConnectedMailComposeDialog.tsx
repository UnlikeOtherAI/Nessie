import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { Dialog } from '../../shared/Dialog'
import { MailComposeOpening, type MailComposeOpeningProps } from './MailComposeOpening'

/**
 * The one compose dialog used by chat doorways and claimed chat-card drafts.
 * It mounts the canonical composer once; maximize only changes the shared
 * dialog shell, so typed fields remain mounted through both transitions.
 */
export const ConnectedMailComposeDialog = ({
  open, ...compose
}: MailComposeOpeningProps & { open: boolean }) => {
  const { t } = useTranslation('mailConnections')
  const layout = useNavigationLayout()
  const [maximized, setMaximized] = useState(false)
  const full = layout === 'single' || maximized

  return (
    <Dialog
      headerActions={layout !== 'single' ? (
        <button
          aria-label={maximized ? t('compose.restoreComposer') : t('compose.maximizeComposer')}
          className="admin-button admin-button-secondary admin-button-compact"
          data-testid={maximized ? 'mail-compose-dialog-restore' : 'mail-compose-dialog-maximize'}
          onClick={() => setMaximized((current) => !current)}
          type="button"
        >
          {maximized ? t('compose.restore') : t('compose.maximize')}
        </button>
      ) : undefined}
      onClose={compose.onClose}
      open={open}
      size={full ? 'full' : 'xl'}
      title={t('mail.compose')}
    >
      <div
        className="flex min-h-0 flex-1 flex-col"
        data-fullscreen={full ? 'true' : 'false'}
        data-testid="connected-mail-compose-dialog"
      >
        <MailComposeOpening {...compose} />
      </div>
    </Dialog>
  )
}
