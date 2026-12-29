import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { T3ExecutionIssuerReview } from '@nessie/schemas/t3-session/execution-issuer'
import { Dialog } from '../../shared/Dialog'
import { DataTable } from '../../shared/DataTable'
import { FormActions, FormError } from '../../shared/FormActions'

export const executionReviewStatus = (review: T3ExecutionIssuerReview, now: number) =>
  review.status === 'revoked' ? 'revoked'
    : Date.parse(review.expiresAt) <= now || (review.status !== 'active' && review.challenge.expiresAtMs <= now)
      ? 'expired' : review.status

export const ExecutionIssuerPermissions = ({ rows, now, onSelect }: {
  rows: T3ExecutionIssuerReview[]; now: number; onSelect: (id: string) => void
}) => {
  const { t, i18n } = useTranslation('executors')
  const dates = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' })
  return <DataTable rows={rows} rowKey={row => row.enrollmentId} expandable={false} stackBelowSm
    label={t('executionIssuer.permissions')} empty={<p>{t('executionIssuer.noPermissions')}</p>}
    columns={[{ key: 'status', header: t('sessions.status'), render: row =>
      <span data-execution-enrollment={row.enrollmentId}>
        {t(`executionIssuer.status.${executionReviewStatus(row, now)}`)}
      </span> },
    { key: 'expires', header: t('executionIssuer.originalExpiry'), render: row =>
      dates.format(new Date(row.expiresAt)) }]}
    onRowClick={row => onSelect(row.enrollmentId)} rowActionLabel={() => t('executionIssuer.review')} />
}

/** Canonical status drives presentation only; the server checks both proofs.
 * The private boundary includes the portal footer as well as the review body.
 */
export const ExecutionIssuerReview = ({ review, computer, team, now, pending, error, verification,
  verifying, codeReady, revoking, onVerify, onApprove, onRevoke, onCancelRevoke, onRefresh, onClose }: {
  review: T3ExecutionIssuerReview; computer: string; team: string; now: number; pending: boolean
  error: string | null; verification?: ReactNode; verifying: boolean; codeReady: boolean; revoking: boolean
  onVerify: () => void; onApprove: () => void; onRevoke: () => void; onCancelRevoke: () => void
  onRefresh: () => void; onClose: () => void
}) => {
  const { t, i18n } = useTranslation('executors')
  const { t: common } = useTranslation('common')
  const dismiss = useRef<HTMLButtonElement>(null)
  const status = executionReviewStatus(review, now)
  const request = status === 'pending-local' || status === 'pending-human'
  const confirming = revoking && status !== 'revoked'
  const title = confirming ? 'executionIssuer.revokeTitle'
    : request ? 'executionIssuer.title' : 'executionIssuer.statusTitle'
  const dates = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  // A pending request can time out while the original permission expiry is still in the future.
  const showDeadline = review.status === 'pending-local' || review.status === 'pending-human'
  return <Dialog open title={t(title)}
    initialFocusRef={dismiss} onClose={onClose} dismissDisabled={pending}
    footer={<div data-nessie-private="human-approval"><FormActions className="px-4 pb-4 [&>div]:flex-wrap">
      <button ref={dismiss} type="button" className="admin-button admin-button-secondary" disabled={pending}
        onClick={confirming ? onCancelRevoke : onClose}>{common(request || confirming ? 'cancel' : 'close')}</button>
      {status !== 'revoked' ? <button type="button" className="admin-button admin-button-danger"
        disabled={pending} onClick={onRevoke}>{t(revoking ? 'executionIssuer.confirmRevoke' : 'executionIssuer.revoke')}</button>
        : null}
      {!revoking && status === 'pending-human' ? <button type="button"
        className="admin-button admin-button-primary" disabled={pending || (verifying && !codeReady)}
        onClick={verifying ? onApprove : onVerify}>{t(verifying ? 'executionIssuer.approve' : 'review.sendCode')}</button>
        : null}
    </FormActions></div>}>
    <div className="grid gap-4" data-testid="execution-issuer-review" data-execution-issuer-status={status}
      data-nessie-private="human-approval">
      {confirming || request
        ? <p>{t(confirming ? 'executionIssuer.revokeExplanation' : 'executionIssuer.explanation')}</p> : null}
      <dl className="grid grid-cols-[fit-content(50%)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm [overflow-wrap:anywhere]">
        <dt>{t('retainedImport.computer')}</dt><dd className="break-words">{computer}</dd>
        <dt>{t('retainedImport.team')}</dt><dd className="break-words">{team}</dd>
        {showDeadline ? <>
          <dt>{t('executionIssuer.approvalDeadline')}</dt><dd>{dates.format(review.challenge.expiresAtMs)}</dd>
        </> : null}
        <dt>{t(status === 'active' ? 'retainedImport.expires' : 'executionIssuer.originalExpiry')}</dt>
        <dd>{dates.format(new Date(review.expiresAt))}</dd>
      </dl>
      <p role="status">{t(`executionIssuer.status.${status}`)}</p>
      {!confirming && !request ? <p>{t('executionIssuer.scope')}</p> : null}
      {!revoking && status === 'pending-local' ? <p>{t('executionIssuer.localStep', { computer })}</p> : null}
      {!revoking && status === 'pending-human' ? verification : null}
      <details className="text-sm">
        <summary className="cursor-pointer py-3">{t('retainedImport.verifyDetails')}</summary>
        <dl className="grid gap-2 break-all font-mono">
          <dt>{t('retainedImport.fingerprint')}</dt><dd>{review.keyId}</dd>
          <dt>{t('retainedImport.enrollmentId')}</dt><dd>{review.enrollmentId}</dd>
          <dt>{t('executionIssuer.origin')}</dt><dd>{review.descriptor.pairedOrigin}</dd>
          <dt>{t('executionIssuer.release')}</dt><dd>{review.descriptor.custody.releaseDigest}</dd>
          <dt>{t('executionIssuer.service')}</dt><dd>{review.descriptor.custody.serviceImageDigest}</dd>
        </dl>
      </details>
      <button type="button" className="admin-button admin-button-secondary justify-self-start"
        onClick={onRefresh} disabled={pending}>{t('retainedImport.refresh')}</button>
      <FormError>{error}</FormError>
    </div>
  </Dialog>
}
