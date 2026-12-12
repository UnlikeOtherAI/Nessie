import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectedMailAccountRecord, ConnectedMailMessage, MailReplyMode, MailComposeCardRecord } from '@nessie/schemas'

import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { Dialog } from '../../shared/Dialog'
import {
  ConnectedMailCompose,
  type MailComposeDraft,
} from './ConnectedMailCompose'
import type { MailAddress } from '../../../facades/mail/hooks'

type ConnectedMailComposeDialogProps = {
  account: ConnectedMailAccountRecord
  accounts?: ConnectedMailAccountRecord[]
  address: MailAddress
  composeId?: string
  forwardMessage?: ConnectedMailMessage
  gmailDraftId?: string
  initialDraft?: MailComposeDraft
  newCompose?: boolean
  onClose: () => void
  onNewComposeReady?: () => void
  onOpenSettings: () => void
  onSent: () => void
  onStartNewEmail?: (composeId: string) => void
  onSwitchAccount?: (next: MailAddress) => void
  open: boolean
  replyTo?: ConnectedMailMessage
  replyMode?: MailReplyMode
  replyReference?: Pick<MailComposeCardRecord, 'inReplyTo' | 'threadId'>
}

/**
 * The one compose dialog used by chat doorways and claimed chat-card drafts.
 * It mounts the canonical composer once; maximize only changes the shared
 * dialog shell, so typed fields remain mounted through both transitions.
 */
export const ConnectedMailComposeDialog = ({
  account,
  accounts,
  address,
  composeId,
  forwardMessage,
  gmailDraftId,
  initialDraft,
  newCompose,
  onClose,
  onNewComposeReady,
  onOpenSettings,
  onSent,
  onStartNewEmail,
  onSwitchAccount,
  open,
  replyTo,
  replyMode,
  replyReference,
}: ConnectedMailComposeDialogProps) => {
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
      onClose={onClose}
      open={open}
      size={full ? 'full' : 'xl'}
      title={t('mail.compose')}
    >
      <div
        className="flex min-h-0 flex-1 flex-col"
        data-fullscreen={full ? 'true' : 'false'}
        data-testid="connected-mail-compose-dialog"
      >
        <ConnectedMailCompose
          account={account}
          accounts={accounts}
          address={address}
          composeId={composeId}
          forwardMessage={forwardMessage}
          gmailDraftId={gmailDraftId}
          initialDraft={initialDraft}
          newCompose={newCompose}
          onNewComposeReady={onNewComposeReady}
          onOpenSettings={onOpenSettings}
          onSent={onSent}
          onStartNewEmail={onStartNewEmail}
          onSwitchAccount={onSwitchAccount}
          replyTo={replyTo}
          replyMode={replyMode}
          replyReference={replyReference}
        />
      </div>
    </Dialog>
  )
}
