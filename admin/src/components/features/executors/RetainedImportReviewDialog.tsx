import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { Notice } from '../../primitives/Notice'

/** Presentation only. The canonical facade supplies live recipient/scope,
 * verified possession and current human approval requirements. This component
 * never turns a browser event, pairing role or discovery result into proof.
 */
export type RetainedImportReview = {
  kind: 'issuer' | 'import' | 'revoke'
  computer: string
  source: string
  recipient: string
  team: string
  scope: { kind: 'whole_source' } | { kind: 'threads'; count: number; titles: readonly string[] }
  expiresAt: string
  fingerprint: string
  /** Public source identity shown behind verifiable details, never proof bytes. */
  details: readonly { label: string; value: string }[]
}

export const RetainedImportReviewDialog = ({ review, pending, canConfirm, error, verification, confirmLabel,
  children, secondaryActions, onConfirm, onClose }: {
  review: RetainedImportReview
  pending: boolean
  /** A live canonical approval/readiness result, never local permission inference. */
  canConfirm: boolean
  error?: string | null
  /** The existing canonical human-presence challenge controls, when required. */
  verification?: ReactNode
  confirmLabel?: string
  children?: ReactNode
  secondaryActions?: ReactNode
  onConfirm: () => void
  onClose: () => void
}) => {
  const { t, i18n } = useTranslation('executors')
  const { t: common } = useTranslation('common')
  const cancelRef = useRef<HTMLButtonElement>(null)
  const expires = new Date(review.expiresAt)
  const expiry = Number.isFinite(expires.getTime())
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(expires) : null
  return <Dialog open title={t(`retainedImport.review.${review.kind}`)} initialFocusRef={cancelRef}
    dismissDisabled={pending} onClose={onClose}
    footer={<FormActions className="px-4 pb-4 [&>div]:flex-wrap [&>div]:justify-end">
      <button ref={cancelRef} className="admin-button admin-button-secondary" disabled={pending}
        onClick={onClose} type="button">{common('cancel')}</button>
      {secondaryActions}
      <button className={`admin-button ${review.kind === 'revoke' ? 'admin-button-danger' : 'admin-button-primary'}`}
        data-nessie-private={review.kind === 'issuer' ? 'human-approval' : undefined}
        disabled={pending || !canConfirm || (review.kind !== 'revoke' && !expiry)} onClick={onConfirm} type="button">
        {confirmLabel ?? t(`retainedImport.action.${review.kind}`)}
      </button>
    </FormActions>}>
    <div className="grid gap-4" data-testid="retained-import-review">
      <p>{t(`retainedImport.explain.${review.kind}`)}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt>{t('retainedImport.computer')}</dt><dd className="break-words">{review.computer}</dd>
        <dt>{t('retainedImport.source')}</dt><dd className="break-words">{review.source}</dd>
        <dt>{t('retainedImport.recipient')}</dt><dd className="break-words">{review.recipient}</dd>
        <dt>{t('retainedImport.team')}</dt><dd className="break-words">{review.team}</dd>
        <dt>{t('retainedImport.scope')}</dt><dd>{review.scope.kind === 'whole_source'
          ? t('retainedImport.wholeSource') : t('retainedImport.selected', { count: review.scope.count })}</dd>
        <dt>{t('retainedImport.expires')}</dt><dd>{expiry ?? t('retainedImport.expiryUnavailable')}</dd>
      </dl>
      {review.scope.kind === 'threads' && review.scope.titles.length ? <ul className="list-disc pl-5 text-sm">
        {review.scope.titles.map((title, index) => <li className="break-words" key={index}>{title}</li>)}
      </ul> : null}
      {review.kind !== 'revoke' ? <Notice tone="info">{t('retainedImport.baseline')}</Notice> : null}
      {review.kind === 'import' ? <p className="text-sm text-[color:var(--tx2)]" data-nessie-private="native-owner-handoff">
        {t('retainedImport.localConfirmation', { computer: review.computer })}
      </p> : null}
      <details className="text-sm">
        <summary className="cursor-pointer py-3">{t('retainedImport.verifyDetails')}</summary>
        <dl className="grid gap-2">
          <dt>{t('retainedImport.fingerprint')}</dt><dd className="break-all font-mono">{review.fingerprint}</dd>
          {review.details.map(detail => <div key={detail.label}>
            <dt>{detail.label}</dt><dd className="break-all font-mono">{detail.value}</dd>
          </div>)}
        </dl>
      </details>
      {verification ? <div data-nessie-private="human-verification">{verification}</div> : null}
      {children}
      <FormError>{error}</FormError>
    </div>
  </Dialog>
}
