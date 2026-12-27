import { useTranslation } from 'react-i18next'

export type GmailSendOutcome = {
  id: string
  kind: 'queued' | 'checking' | 'restoring' | 'delivery_unknown' | 'update_unknown' | 'sent'
  isDispatching?: boolean
}

type GmailSendOutcomePanelProps = {
  error?: string | null
  onBackToMail: () => void
  onStartNewEmail: () => void
  onUndo: () => void
  outcome: GmailSendOutcome
  undoPending: boolean
}

/** A recovered Gmail action is an outcome, never an editable resend form. */
export const GmailSendOutcomePanel = ({
  error, onBackToMail, onStartNewEmail, onUndo, outcome, undoPending,
}: GmailSendOutcomePanelProps) => {
  const { t } = useTranslation('mailConnections')
  return (
  <section className="px-[var(--page-gutter)] py-6" data-testid="connected-mail-sent">
    <p aria-live="polite" className="text-sm text-[color:var(--tx)]">
      {outcome.kind === 'queued' ? t('compose.queued')
        : outcome.kind === 'checking' ? outcome.isDispatching ? t('compose.delivering') : t('compose.checking')
            : outcome.kind === 'restoring' ? t('compose.restoring')
              : outcome.kind === 'delivery_unknown' ? t('compose.deliveryUnconfirmed')
                : outcome.kind === 'update_unknown' ? t('compose.updateUnconfirmed')
                  : t('compose.sent')}
    </p>
    {outcome.kind === 'queued' && error ? <p role="alert" className="text-sm text-[color:var(--danger)]">{error}</p> : null}
    {outcome.kind === 'queued' && outcome.id ? <button className="mt-3 admin-button admin-button-secondary" disabled={undoPending} onClick={onUndo} type="button">{t('compose.undoSend')}</button> : null}
    {outcome.kind === 'delivery_unknown' ? <button className="mt-3 admin-button admin-button-secondary" onClick={onStartNewEmail} type="button">{t('compose.checkedSent')}</button> : null}
    {outcome.kind === 'update_unknown' ? <button className="mt-3 admin-button admin-button-secondary" onClick={onStartNewEmail} type="button">{t('compose.checkedGmail')}</button> : null}
    <button className="ml-2 mt-3 admin-button admin-button-primary" onClick={onBackToMail} type="button">{t('mail.back')}</button>
  </section>
  )
}
