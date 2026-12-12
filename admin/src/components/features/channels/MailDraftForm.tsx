import '../../shared/email-composer/email-composer.css'
import './agent-cards.css'
import { Skeleton } from '../../primitives/Skeleton'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { ChatCardShell } from '../../shared/ChatCardShell'
import { EmailComposer, type EmailComposerField, type EmailComposerMedia } from '../../shared/email-composer/EmailComposer'
import { emailMediaProblems, useEmailMediaCheck } from '../../shared/email-composer/use-email-media-check'
import { FormError } from '../../shared/FormActions'

type Draft = { mailboxAddress: string; to: string[]; cc?: string[]; bcc?: string[]; subject: string; text: string }

/** The `-- ` line a sent text part puts before its signature (RFC 3676). */
const SIGNATURE_DELIMITER = '\n-- \n'

/**
 * A frozen draft's text already carries the signature it will leave with;
 * the composer draws the body and the signature apart, as it does while one is
 * written.
 */
export const splitSignedText = (text: string): { body: string; signature: string | null } => {
  const at = text.lastIndexOf(SIGNATURE_DELIMITER)
  if (at < 0) return { body: text, signature: null }
  return { body: text.slice(0, at).replace(/\s+$/, ''), signature: text.slice(at + SIGNATURE_DELIMITER.length).trim() || null }
}

/**
 * The chat email card, shared by frozen approvals and editable Clients
 * replies: the one email composer inside a chat card. An editable body is the
 * composer's rich editor with its signature (`signature`); a frozen one is the
 * text exactly as it will leave, its signature under it.
 */
export const MailDraftForm = ({ draft, loading, failed, pending, error, onSend, onCancel, onBodyChange,
  attachments, media, replyContext, sendError, showHeading = true, signature }: {
  draft?: Draft; loading: boolean; failed: boolean; pending: boolean; error: string | null
  onSend: () => void; onCancel: () => void; onBodyChange?: (body: string) => void
  attachments?: ReactNode; replyContext?: ReactNode
  media?: EmailComposerMedia
  sendError?: unknown
  showHeading?: boolean
  /** The signature an editable draft will carry (`ComposerSignature`). */
  signature?: ReactNode
}) => {
  const { t } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { t: mail } = useTranslation('mailConnections')
  const reviewedDraft = failed ? undefined : draft
  const mediaReview = useEmailMediaCheck(onBodyChange ? media?.check : undefined, reviewedDraft?.text ?? '', sendError)
  const frozen = reviewedDraft && !onBodyChange ? splitSignedText(reviewedDraft.text) : null
  const fields: EmailComposerField[] = reviewedDraft ? [
    { key: 'from', label: t('child.from'), value: reviewedDraft.mailboxAddress },
    { key: 'to', label: t('child.to'), value: reviewedDraft.to.join(', ') },
    ...(reviewedDraft.cc?.length ? [{ key: 'cc', label: t('child.cc'), value: reviewedDraft.cc.join(', ') }] : []),
    ...(reviewedDraft.bcc?.length ? [{ key: 'bcc', label: t('child.bcc'), value: reviewedDraft.bcc.join(', ') }] : []),
    { key: 'subject', label: t('child.subject'), value: reviewedDraft.subject },
  ] : []
  return <ChatCardShell testId="mail-draft-form" className="agent-card">
    {showHeading ? <header className="agent-card-header"><h3 className="agent-card-title">{t('child.emailToSend')}</h3></header> : null}
    <div className="agent-card-body">
      {reviewedDraft ? <>
        {replyContext}
        <EmailComposer
          attachments={attachments}
          body={{
            label: mail('compose.message'),
            maxLength: 100_000,
            // A frozen draft is its text part as it leaves, so it reads as text.
            format: frozen ? 'plain' : 'rich',
            onChange: frozen ? undefined : onBodyChange,
            value: frozen ? frozen.body : reviewedDraft.text,
          }}
          disabled={pending || loading}
          fields={fields}
          media={media}
          mediaReview={mediaReview}
          signature={frozen ? frozen.signature ? (
            <div className="text-sm text-[color:var(--tx2)]">
              <p aria-hidden="true" className="mb-1 text-[color:var(--tx3)]">--</p>
              <p className="whitespace-pre-wrap">{frozen.signature}</p>
            </div>
          ) : undefined : signature}
        />
      </> : null}
      {loading ? <Skeleton label={t('child.approvalGate.loadingFullEmail')} variant="detail" /> : null}
      {failed ? <FormError>{t('child.approvalGate.emailUnavailable')}</FormError> : null}
      <FormError>{emailMediaProblems(sendError).length ? null : error}</FormError>
    </div>
    <footer className="agent-card-footer">
      <button className="admin-button admin-button-primary admin-button-compact" type="button"
        disabled={!reviewedDraft || !reviewedDraft.text.trim() || loading || pending || mediaReview.blocked}
        onClick={onSend}>{mail('compose.send')}</button>
      <button className="admin-button admin-button-secondary admin-button-compact" type="button"
        disabled={pending} onClick={onCancel}>{common('cancel')}</button>
    </footer>
  </ChatCardShell>
}
