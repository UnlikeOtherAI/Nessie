import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { ExecutorSsoVerification, RetainedImportChallengeInput } from '@nessie/schemas'
import type { RetainedImportFacade } from '../../../facades/executors/retained-import'
import { useNow } from '../../../hooks/useNow'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { RetainedImportReviewDialog } from './RetainedImportReviewDialog'
import { ExecutorSsoVerificationFields } from './ExecutorSsoVerificationFields'
import { retainedReviewPresentation, type RetainedRecipientDisplay } from './retained-review-presentation'

export const useRetainedReview = (
  facade: RetainedImportFacade, enrollmentId: string, onImport: (id: string) => void) => {
  const { t } = useTranslation('executors')
  const now = useNow(1_000)
  const [stage, setStage] = useState<'issuer' | 'import' | 'revoke'>('issuer')
  const [verification, setVerification] = useState<ExecutorSsoVerification | null>(null)
  const [verificationExpiry, setVerificationExpiry] = useState(0)
  const [twoFactorRequired, setTwoFactorRequired] = useState(false)
  const [attempt, setAttempt] = useState<RetainedImportChallengeInput | null>(null)
  const [error, setError] = useState<string | null>(null)
  const issuer = facade.issuer.data
  const status = issuer && issuer.status !== 'revoked' && issuer.challenge.expiresAtMs <= now ? 'expired' : issuer?.status
  useEffect(() => {
    setVerification(null)
    // A new status invalidates the previous human step. The mutation cache is
    // also cleared after every submission; neither codes nor proofs persist.
  }, [status, enrollmentId, facade.issuer.isError])
  const pending = facade.verification.isPending || facade.approve.isPending
    || facade.requestImport.isPending || facade.revokeIssuer.isPending
  const failed = (cause: unknown) => setError(t(cause instanceof ApiClientError && cause.status === 403
    ? 'retainedImport.denied' : 'retainedImport.requestFailed'))
  const startVerification = () => {
    setError(null); setVerification(null)
    facade.verification.mutate(enrollmentId, { onSuccess: challenge => {
      setVerification({ challengeId: challenge.challengeId, code: '' })
      setVerificationExpiry(Date.parse(challenge.expiresAt))
      setTwoFactorRequired(challenge.twoFactorRequired)
    }, onError: failed, onSettled: () => facade.verification.reset() })
  }
  const ready = (entry: ExecutorSsoVerification | null) => !entry || (
    verificationExpiry > now && /^\d{6}$/.test(entry.code)
    && (!twoFactorRequired || /^\d{6}$/.test(entry.twoFactorCode ?? '')))
  const confirm = (entry = verification) => {
    if (!issuer || pending || facade.issuer.isError) return
    setError(null)
    if (stage === 'revoke') {
      facade.revokeIssuer.mutate(enrollmentId, { onSuccess: () => { setStage('issuer'); setVerification(null) }, onError: failed })
    } else if (stage === 'import') {
      if (!attempt || status !== 'active' || attempt.grantExpiresAtMs <= Date.now()) return
      facade.requestImport.mutate(attempt, { onSuccess: challenge => onImport(challenge.challengeId), onError: failed })
    } else if (status === 'active') {
      setAttempt({ requestId: crypto.randomUUID(), issuerEnrollmentId: enrollmentId, selection: { kind: 'whole_source' },
        acceptedBaseline: 'not_attested_by_original_source', grantExpiresAtMs: issuer.challenge.expiresAtMs })
      setStage('import')
    } else if (status === 'pending-human') {
      if (!entry) { startVerification(); return }
      if (!ready(entry) || verificationExpiry <= Date.now()) return
      facade.approve.mutate({ enrollmentId, approval: { keyId: issuer.challenge.keyId,
        delegation: 'prospective-source-issuer', ssoVerification: entry } }, {
        onSuccess: () => setVerification(null),
        onError: cause => setError(t(cause instanceof ApiClientError && cause.status === 403
          ? 'retainedImport.denied' : 'retainedImport.verificationFailed')),
        onSettled: () => { setVerification(null); facade.approve.reset() },
      })
    }
  }
  const canRevoke = status !== 'revoked'
  const canConfirm = (entry = verification) => stage === 'revoke' ? canRevoke : stage === 'import' ? status === 'active'
    : status === 'active' || (status === 'pending-human' && ready(entry))
  return { t, now, stage, setStage, verification, setVerification, verificationExpiry, twoFactorRequired,
    error, issuer, status, pending, startVerification, confirm, canRevoke, canConfirm }
}

export const RetainedEnrollmentReview = ({ enrollmentId, facade, display, onClose, onImport }: {
  enrollmentId: string
  facade: RetainedImportFacade
  display: RetainedRecipientDisplay
  onClose: () => void
  onImport: (grantId: string) => void
}) => {
  const { t, now, stage, setStage, verification, setVerification, verificationExpiry, twoFactorRequired,
    error, issuer, status, pending, startVerification, confirm, canRevoke, canConfirm } =
    useRetainedReview(facade, enrollmentId, onImport)
  if (!issuer || facade.issuer.isError) return <Dialog open dismissDisabled={pending}
    onClose={onClose} title={t('retainedImport.reviewAction')}>
    <QueryState query={facade.issuer} loadingLabel={t('retainedImport.loading')}
      errorLabel={t(facade.issuer.error instanceof ApiClientError && facade.issuer.error.status === 403
        ? 'retainedImport.denied' : 'retainedImport.unavailable')}>{() => null}</QueryState>
  </Dialog>
  return <RetainedImportReviewDialog review={{ ...retainedReviewPresentation(t, display, issuer.challenge), kind: stage,
    scope: { kind: 'whole_source' }, expiresAt: new Date(issuer.challenge.expiresAtMs).toJSON() ?? '',
    fingerprint: issuer.challenge.keyId }} pending={pending} canConfirm={canConfirm()} error={error}
    confirmLabel={stage === 'issuer' ? status === 'active' ? t('retainedImport.action.import')
      : !verification && status === 'pending-human' ? t('review.sendCode') : t('retainedImport.action.issuer') : undefined}
    onConfirm={() => confirm()} onClose={onClose}
    secondaryActions={stage !== 'revoke' && canRevoke ? <button type="button" disabled={pending}
      className="admin-button admin-button-secondary" onClick={() => { setVerification(null); setStage('revoke') }}>
      {t('retainedImport.action.revoke')}</button> : null}
    verification={stage === 'issuer' && status === 'pending-human' ? <>
      <ExecutorSsoVerificationFields verification={verification} twoFactorRequired={twoFactorRequired}
        pending={pending} onChange={setVerification} onResend={startVerification} />
      {verification && verificationExpiry <= now ? <p role="status">{t('retainedImport.codeExpired')}</p> : null}
    </> : null}>
    <p role="status" className="text-sm">{t(`retainedImport.status.${status!}`)}</p>
    <button type="button" className="admin-button admin-button-secondary justify-self-start"
      disabled={pending || facade.issuer.isFetching} onClick={() => void facade.issuer.refetch()}>
      {t('retainedImport.refresh')}</button>
  </RetainedImportReviewDialog>
}
