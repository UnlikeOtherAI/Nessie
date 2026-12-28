import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorSsoVerification } from '@nessie/schemas'
import type { T3ExecutionIssuerFacade } from '../../../facades/executors/t3-session/use-execution-issuer'
import { useNow } from '../../../hooks/useNow'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { ExecutorSsoVerificationFields } from './ExecutorSsoVerificationFields'
import { ExecutionIssuerReview } from './ExecutionIssuerReview'

export const useExecutionIssuerReview = (facade: T3ExecutionIssuerFacade, enrollmentId: string) => {
  const { t } = useTranslation('executors')
  const now = useNow(1_000)
  const [verification, setVerification] = useState<ExecutorSsoVerification | null>(null)
  const [expiresAt, setExpiresAt] = useState(0)
  const [twoFactorRequired, setTwoFactorRequired] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const row = facade.review.data
  const canVerify = !facade.review.isError && row?.status === 'pending-human'
    && row.challenge.expiresAtMs > now && Date.parse(row.expiresAt) > now
  const pending = facade.verification.isPending || facade.approve.isPending || facade.revoke.isPending
  useEffect(() => { setVerification(null) }, [enrollmentId, canVerify, row?.keyId])
  const failed = () => setError(t('retainedImport.requestFailed'))
  const verify = () => {
    if (!canVerify || pending) return
    setVerification(null); setError(null)
    facade.verification.mutate(enrollmentId, { onSuccess: challenge => {
      setVerification({ challengeId: challenge.challengeId, code: '' })
      setExpiresAt(Date.parse(challenge.expiresAt)); setTwoFactorRequired(challenge.twoFactorRequired)
    }, onError: failed, onSettled: () => facade.verification.reset() })
  }
  const ready = (entry: ExecutorSsoVerification | null) => Boolean(
    entry && expiresAt > now && /^\d{6}$/.test(entry.code)
    && (!twoFactorRequired || /^\d{6}$/.test(entry.twoFactorCode ?? '')))
  const approve = (entry = verification) => {
    if (!row || !entry || !canVerify || !ready(entry) || pending || expiresAt <= Date.now()) return
    setError(null)
    facade.approve.mutate({ id: enrollmentId, approval: { keyId: row.keyId, ssoVerification: entry } }, {
      onError: failed,
      // Never retain an entered UOA code or replay it after an uncertain response.
      onSettled: () => { setVerification(null); facade.approve.reset() },
    })
  }
  const revoke = () => {
    if (pending || facade.review.isError) return
    setVerification(null); setError(null)
    if (!revoking) { setRevoking(true); return }
    facade.revoke.mutate(enrollmentId, { onSuccess: () => setRevoking(false), onError: failed })
  }
  return { t, now, verification, setVerification, expiresAt, twoFactorRequired, revoking, setRevoking,
    error, row, canVerify, pending, verify, ready, approve, revoke }
}

export const ExecutionIssuerReviewFlow = ({ facade, enrollmentId, computer, team, onClose }: {
  facade: T3ExecutionIssuerFacade; enrollmentId: string; computer: string; team: string; onClose: () => void
}) => {
  const { t, now, verification, setVerification, expiresAt, twoFactorRequired, revoking, setRevoking,
    error, row, pending, verify, ready, approve, revoke } = useExecutionIssuerReview(facade, enrollmentId)
  const codeReady = ready(verification)
  if (!row || facade.review.isError) return <Dialog open onClose={onClose} title={t('executionIssuer.doorway')}>
    <div data-nessie-private="human-approval"><QueryState query={facade.review}
      loadingLabel={t('executionIssuer.loading')} errorLabel={t('executionIssuer.unavailable')}>{() => null}</QueryState></div>
  </Dialog>
  return <ExecutionIssuerReview review={row} computer={computer} team={team} now={now} pending={pending}
    error={error} verifying={Boolean(verification)} codeReady={codeReady} revoking={revoking}
    onClose={onClose} onRefresh={() => { setVerification(null); void facade.review.refetch() }}
    onVerify={verify} onApprove={() => approve()} onRevoke={revoke} onCancelRevoke={() => setRevoking(false)}
    verification={<>
      <ExecutorSsoVerificationFields verification={verification} twoFactorRequired={twoFactorRequired}
        pending={pending} onChange={setVerification} onResend={verify} onConfirm={() => approve()} />
      {verification && expiresAt <= now ? <p role="status">{t('retainedImport.codeExpired')}</p> : null}
    </>} />
}
