import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { MailAddress } from '../../../facades/mail/hooks'
import { EmailComposer, type EmailComposerMedia } from '../../shared/email-composer/EmailComposer'
import type { EmailMediaReview } from '../../shared/email-composer/use-email-media-check'
import { ComposerSignature } from '../email-signatures/ComposerSignature'
import type { MailComposeDraft, RecipientErrors, RecipientField } from './mail-compose-draft'

export const ConnectedMailComposerFields = ({
  address, accountAddress, attachments, disabled, draft, errors, media, mediaReview, onRecipient, onUpdate,
}: {
  address: MailAddress
  accountAddress: string
  attachments: ReactNode
  disabled: boolean
  draft: MailComposeDraft
  errors: RecipientErrors
  media?: EmailComposerMedia
  mediaReview: EmailMediaReview
  onRecipient: (field: RecipientField, value: string) => void
  onUpdate: (patch: Partial<MailComposeDraft>) => void
}) => {
  const { t } = useTranslation('mailConnections')
  return <EmailComposer
    attachments={attachments}
    body={{
      // Gmail drafts are plain text both ways; a connected mailbox sends the formatting.
      format: address.source === 'gmail' ? 'plain' : 'rich',
      label: t('compose.message'),
      onChange: (body) => onUpdate({ body }),
      value: draft.body,
    }}
    disabled={disabled}
    fields={[
      { key: 'from', label: t('compose.from'), value: accountAddress },
      { key: 'to', label: t('compose.to'), value: draft.to, onChange: (to) => onRecipient('to', to),
        error: errors.to, required: true },
      { key: 'cc', label: t('compose.cc'), value: draft.cc, onChange: (cc) => onRecipient('cc', cc), error: errors.cc },
      { key: 'bcc', label: t('compose.bcc'), value: draft.bcc, onChange: (bcc) => onRecipient('bcc', bcc), error: errors.bcc },
      { key: 'subject', label: t('compose.subject'), value: draft.subject, onChange: (subject) => onUpdate({ subject }) },
    ]}
    media={media}
    mediaReview={mediaReview}
    signature={<ComposerSignature
      accountId={`${address.source === 'mailbox' ? 'mailbox' : 'comms'}:${address.accountId}`}
      address={accountAddress}
      onChange={(includeSignature) => onUpdate({ includeSignature })}
      value={draft.includeSignature ?? null}
    />}
    testId="mail-compose"
  />
}
