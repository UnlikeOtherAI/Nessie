import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useNow } from '../../../hooks/useNow'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useRetainedReview } from '../../../components/features/executors/RetainedEnrollmentReview'
import { retainedImportErrorKey, type useRetainedPanel } from '../../../components/features/executors/RetainedImportPanel'
import type { RetainedImportReview } from '../../../components/features/executors/RetainedImportReviewDialog'
import { retainedReviewPresentation } from '../../../components/features/executors/retained-review-presentation'
import type { AccountFrame } from './AccountSection'
import { useAdminList } from './AdminContent'
import { Review } from './ComputerReviews'
import { useApprovalFields } from './ComputerVerification'

type Props = { frame: AccountFrame; panel: ReturnType<typeof useRetainedPanel> }

function useReviewDetails() {
  const { t, i18n } = useTranslation('executors')
  return (items: AdminItem[], review: RetainedImportReview) => {
    const line = (id: string, label: string, detail: string) => items.push({ id, kind: 'row', label, detail })
    const expiry = new Date(review.expiresAt)
    items.push({ id: 'explanation', kind: 'notice', label: t(`retainedImport.explain.${review.kind}`),
      tone: review.kind === 'revoke' ? 'warning' : undefined })
    for (const key of ['computer', 'source', 'recipient', 'team'] as const) {
      line(key, t(`retainedImport.${key}`), review[key])
    }
    line('scope', t('retainedImport.scope'), review.scope.kind === 'whole_source'
      ? t('retainedImport.wholeSource') : t('retainedImport.selected', { count: review.scope.count }))
    line('expires', t('retainedImport.expires'), Number.isFinite(expiry.getTime())
      ? expiry.toLocaleString(i18n.language) : t('retainedImport.expiryUnavailable'))
    if (review.kind !== 'revoke') items.push({ id: 'baseline', kind: 'notice', label: t('retainedImport.baseline') })
    if (review.kind === 'import') items.push({ id: 'local', kind: 'notice',
      label: t('retainedImport.localConfirmation', { computer: review.computer }) })
    line('fingerprint', t('retainedImport.fingerprint'), review.fingerprint)
    review.details.forEach((entry, index) => line('detail-' + index, entry.label, entry.value))
  }
}

export function Grant({ frame, panel }: Props) {
  const { t, facade, display, select } = panel
  const { state } = useAdminList()
  const details = useReviewDetails()
  const [error, setError] = useState<string>()
  const now = useNow(1_000)
  const { grant: query, revokeGrant } = facade
  const grant = query.data
  const loading = state(query, t(retainedImportErrorKey(query.error)))
  const items: AdminItem[] = loading ?? []
  if (grant && !loading) {
    const status = grant.status !== 'revoked' && grant.expiresAtMs <= now ? 'expired' : grant.status
    const presentation = retainedReviewPresentation(t, display, grant.challenge)
    details(items, { ...presentation, kind: 'revoke',
      scope: grant.selection.kind === 'whole_source' ? grant.selection
        : { kind: 'threads', count: grant.selection.threadIds.length, titles: [] },
      details: [...presentation.details, { label: t('retainedImport.grantId'), value: grant.grantId },
        ...(grant.selection.kind === 'threads' ? [
          { label: t('retainedImport.originalThreads'), value: JSON.stringify(grant.selection.threadIds) },
          { label: t('retainedImport.originalProjects'), value: JSON.stringify(grant.selection.projectIds) },
        ] : [])],
      expiresAt: new Date(grant.expiresAtMs).toJSON() ?? '', fingerprint: grant.challenge.issuerKeyId })
    items.push({ id: 'status', kind: 'notice', label: t(`retainedImport.importStatus.${status}`) })
    if (status === 'pending') items.push({ id: 'handoff', kind: 'notice',
      label: t('retainedImport.localConfirmation', { computer: display.computer }) })
    if (error) items.push({ id: 'failure', kind: 'notice', label: error, tone: 'danger' })
    items.push({ id: 'refresh', kind: 'button', label: t('retainedImport.refresh'),
      disabled: query.isFetching || revokeGrant.isPending, run: () => void query.refetch() })
    if (status !== 'revoked') items.push({ id: 'revoke', kind: 'button', danger: true,
      label: t('retainedImport.action.revoke'), disabled: revokeGrant.isPending, run: () => {
        setError(undefined)
        revokeGrant.mutate(grant.grantId, { onError: cause => setError(t(
          cause instanceof ApiClientError && cause.status === 403
          ? 'retainedImport.denied' : 'retainedImport.requestFailed')) })
      } })
  }
  return <Review frame={frame} title={t('retainedImport.review.revoke')} items={items}
    pending={revokeGrant.isPending} onClose={() => select()} />
}

export function Issuer({ frame, panel, id }: Props & { id: string }) {
  const { t, facade, display, select } = panel
  const { state } = useAdminList()
  const { now, stage, setStage, verification, setVerification, verificationExpiry, twoFactorRequired,
    error, issuer, status, pending, startVerification, confirm, canRevoke, canConfirm } =
    useRetainedReview(facade, id, grantId => select('grant', grantId))
  const details = useReviewDetails()
  const approve = useApprovalFields()
  const loading = state(facade.issuer, t(retainedImportErrorKey(facade.issuer.error)))
  const items: AdminItem[] = loading ?? []
  if (issuer && !loading) {
    details(items, { ...retainedReviewPresentation(t, display, issuer.challenge), kind: stage,
      scope: { kind: 'whole_source' }, expiresAt: new Date(issuer.challenge.expiresAtMs).toJSON() ?? '',
      fingerprint: issuer.challenge.keyId })
    items.push({ id: 'status', kind: 'notice', label: t(`retainedImport.status.${status!}`) },
      { id: 'refresh', kind: 'button', label: t('retainedImport.refresh'), disabled: pending || facade.issuer.isFetching,
        run: () => void facade.issuer.refetch() })
    if (error) items.push({ id: 'failure', kind: 'notice', label: error, tone: 'danger' })
    if (stage === 'issuer' && status === 'pending-human') {
      approve(items, verification, twoFactorRequired, verificationExpiry <= now, pending,
        t('retainedImport.action.issuer'), startVerification, entry => { if (canConfirm(entry)) confirm(entry) })
    } else if (canConfirm()) {
      const action = stage === 'issuer' && status === 'active' ? 'import' : stage
      items.push({ id: 'confirm', kind: 'button', primary: stage !== 'revoke', danger: stage === 'revoke',
        label: t(`retainedImport.action.${action}`), disabled: pending, run: () => confirm() })
    }
    if (stage !== 'revoke' && canRevoke) items.push({ id: 'revoke', kind: 'button', danger: true, disabled: pending,
      label: t('retainedImport.action.revoke'), run: () => { setVerification(null); setStage('revoke') } })
  }
  return <Review frame={frame} title={t(`retainedImport.review.${stage}`)} items={items}
    pending={pending} onClose={() => select()} />
}
