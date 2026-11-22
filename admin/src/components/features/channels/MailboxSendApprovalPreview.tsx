import { useTranslation } from 'react-i18next'
import type { EmailDraftPreview } from '@nessie/schemas'
import { EmailHtmlFrame } from '../mailbox/EmailHtmlFrame'

const RecipientLine = ({ label, recipients }: { label: string; recipients: string[] }) => {
  if (recipients.length === 0) return null
  return (
    <div>
      <dt className="font-semibold text-[color:var(--tx3)]">{label}</dt>
      <dd className="break-all text-[color:var(--tx)]">{recipients.join(', ')}</dd>
    </div>
  )
}

/** The complete, frozen connected-mail message that an approver will authorize. */
export const MailboxSendApprovalPreview = ({ draft }: { draft: EmailDraftPreview }) => {
  const { t } = useTranslation('channels')
  return (
  <section
    className="mt-3 rounded border border-[color:var(--warning-border)] bg-[color:var(--panel)] p-3 text-xs"
    data-testid="mailbox-send-approval-preview"
  >
    <p className="font-semibold text-[color:var(--tx)]">{t('child.emailToSend')}</p>
    <dl className="mt-2 grid gap-1 leading-5">
      <div>
        <dt className="font-semibold text-[color:var(--tx3)]">{t('child.from')}</dt>
        <dd className="break-all text-[color:var(--tx)]">{draft.mailboxAddress}</dd>
      </div>
      <RecipientLine label={t('child.to')} recipients={draft.to} />
      <RecipientLine label={t('child.cc')} recipients={draft.cc} />
      <RecipientLine label={t('child.bcc')} recipients={draft.bcc} />
      <div>
        <dt className="font-semibold text-[color:var(--tx3)]">{t('child.subject')}</dt>
        <dd className="whitespace-pre-wrap text-[color:var(--tx)]">{draft.subject}</dd>
      </div>
    </dl>
    {draft.html !== undefined ? (
      <div className="mt-3 max-h-64 overflow-auto rounded border border-[color:var(--sep)]">
        <EmailHtmlFrame html={draft.html} imagesLoaded inlineDataImages
          title={draft.subject || t('child.emailToSend')} />
      </div>
    ) : (
      <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap rounded border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] p-2 text-[11px] leading-4 text-[color:var(--tx2)]">
        {draft.text}
      </pre>
    )}
    {draft.externalDisclosureSources.length > 0 ? (
      <p className="mt-2 leading-4 text-[color:var(--tx3)]">
        {t('child.externalSources')}{' '}
        {draft.externalDisclosureSources.join(', ')}.
      </p>
    ) : null}
  </section>
  )
}
