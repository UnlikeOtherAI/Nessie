import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { ConnectedMailAccountRecord } from '@nessie/schemas'
import type { MailAddress } from '../../../facades/mail/hooks'
import { EmailComposer, type EmailComposerMedia } from '../../shared/email-composer/EmailComposer'
import type { EmailMediaReview } from '../../shared/email-composer/use-email-media-check'
import { ComposerSignature } from '../email-signatures/ComposerSignature'
import type { MailComposeDraft, RecipientErrors, RecipientField } from './mail-compose-draft'

export const ConnectedMailComposerFields = ({
  accounts,
  address,
  accountAddress,
  attachments,
  disabled,
  draft,
  errors,
  media,
  mediaReview,
  onRecipient,
  onSubmitShortcut,
  onSwitchAccount,
  onUpdate,
}: {
  accounts?: ConnectedMailAccountRecord[]
  address: MailAddress
  accountAddress: string
  attachments: ReactNode
  disabled: boolean
  draft: MailComposeDraft
  errors: RecipientErrors
  media?: EmailComposerMedia
  mediaReview: EmailMediaReview
  onRecipient: (field: RecipientField, value: string) => void
  onSubmitShortcut?: () => void
  onSwitchAccount?: (next: MailAddress) => void
  onUpdate: (patch: Partial<MailComposeDraft>) => void
}) => {
  const { t } = useTranslation('mailConnections')
  const switchable = (accounts ?? []).filter((item) => item.canCompose && item.status === 'active')
  const fromControl = onSwitchAccount && switchable.length >= 2 ? (
    <select
      aria-label={t('compose.from')}
      className="email-composer-input"
      disabled={disabled}
      onChange={(event) => {
        const chosen = switchable.find((item) => `${item.source}:${item.id}` === event.target.value)
        if (chosen) onSwitchAccount({ accountId: chosen.id, source: chosen.source })
      }}
      value={`${address.source}:${address.accountId}`}
    >
      {switchable.map((item) => (
        <option key={`${item.source}:${item.id}`} value={`${item.source}:${item.id}`}>
          {item.label ? `${item.label} (${item.address})` : item.address}
        </option>
      ))}
    </select>
  ) : undefined

  return <EmailComposer
    attachments={attachments}
    body={{
      format: 'rich',
      label: t('compose.message'),
      onChange: (body) => onUpdate({ body }),
      onSubmitShortcut,
      value: draft.body,
    }}
    disabled={disabled}
    fields={[
      {
        control: fromControl,
        key: 'from',
        label: t('compose.from'),
        value: accountAddress,
      },
      {
        error: errors.to,
        inputType: 'chips',
        key: 'to',
        label: t('compose.to'),
        onChange: (to) => onRecipient('to', to),
        required: true,
        value: draft.to,
      },
      {
        error: errors.cc,
        inputType: 'chips',
        key: 'cc',
        label: t('compose.cc'),
        onChange: (cc) => onRecipient('cc', cc),
        value: draft.cc,
      },
      {
        error: errors.bcc,
        inputType: 'chips',
        key: 'bcc',
        label: t('compose.bcc'),
        onChange: (bcc) => onRecipient('bcc', bcc),
        value: draft.bcc,
      },
      { key: 'subject', label: t('compose.subject'), onChange: (subject) => onUpdate({ subject }), value: draft.subject },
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
