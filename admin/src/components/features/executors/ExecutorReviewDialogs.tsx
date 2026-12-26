import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgents } from '../../../facades/agents/hooks'
import {
  useConfirmExecutorAccessChange,
  useConfirmExecutorWorkspacePromotion,
  useExecutorAccess,
  useExecutorAccessChange,
  useExecutorWorkspacePromotion,
  useRejectExecutorAccessChange,
  useRejectExecutorWorkspacePromotion,
} from '../../../facades/executors/hooks'
import type { ExecutorDescriptorRevisionView } from '../../../facades/executors/local-mcp'
import { useUsers } from '../../../facades/users/hooks'
import { FormError } from '../../shared/FormActions'
import { ExecutorConfirmationDialog } from './ExecutorConfirmationDialog'
import { ExecutorGrantedSuite } from './ExecutorGrantedSuite'
import { ExecutorReviewedPolicy } from './ExecutorReviewedPolicy'
import { ExecutorSsoVerificationFields } from './ExecutorSsoVerificationFields'
import { executorChangePresentation } from './executor-change-presentation'
import { useExecutorSsoChallenge } from './executor-sso-challenge'

export type ExecutorAccessChangeDialogProps = {
  accessChangeId: string
  confirmationToken: string | null
  descriptorRevisions?: readonly ExecutorDescriptorRevisionView[]
  onClose: () => void
  onConfirmed?: (change: Record<string, unknown>) => void
  open: boolean
}

export const useComputerAccessReview = ({
  accessChangeId,
  confirmationToken,
  descriptorRevisions,
  onClose,
  onConfirmed,
  open,
}: ExecutorAccessChangeDialogProps) => {
  const { t } = useTranslation('executors')
  const changeQuery = useExecutorAccessChange(open ? accessChangeId : undefined)
  const change = changeQuery.data
  const confirmChange = useConfirmExecutorAccessChange()
  const rejectChange = useRejectExecutorAccessChange()
  const sso = Boolean(change?.requiresFreshVerification && change.verificationMethod === 'sso_code')
  const challenge = useExecutorSsoChallenge({ accessChangeId }, confirmationToken, sso)
  const { verification, setVerification, twoFactorRequired, incomplete: invalid } = challenge
  const [currentPassword, setCurrentPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const pending = confirmChange.isPending || rejectChange.isPending || challenge.sending
  const resetChallenge = challenge.reset

  useEffect(() => {
    resetChallenge()
    setCurrentPassword('')
    setError(null)
  }, [accessChangeId, open, resetChallenge])

  const agents = useAgents({ scope: 'all' })
  const executorAccess = useExecutorAccess(change?.executorId)
  const terms = change?.change ?? {}
  const principal = terms.assignment ?? terms.principal
  const assignment = principal && typeof principal === 'object' ? principal as Record<string, unknown> : {}
  const agentId = typeof terms.agentId === 'string' ? terms.agentId : assignment.agentId
  const personId = terms.kind === 'private_assignment' && assignment.principalKind === 'user'
    && typeof assignment.userId === 'string' ? assignment.userId : undefined
  const users = useUsers(open && Boolean(personId))
  const copy = executorChangePresentation(
    terms,
    agents.data?.find((agent) => agent.id === agentId)?.name,
    users.data?.find((user) => user.id === personId)?.displayName,
  )
  const unavailable = Boolean(change?.requiresFreshVerification && change.verificationMethod !== 'password' && !sso)
  const revisions = executorAccess.data?.executorId === change?.executorId
    ? executorAccess.data?.descriptorRevisions : descriptorRevisions
  const policyFound = terms.kind !== 'descriptor_review' || Boolean(revisions?.some((revision) => revision.revision === terms.revision))
  const latest = [...(revisions ?? [])].sort((a, b) => b.revision - a.revision)[0]
  const grantReady = !(['agent_executor_access', 'agent_executor_grant'].includes(String(terms.kind)) && terms.state === 'allowed')
    || latest?.reviewStatus === 'active'

  const close = () => {
    setCurrentPassword('')
    resetChallenge()
    setError(null)
    onClose()
  }

  const runAction = async (work: () => Promise<void>, fallback: string) => {
    setError(null)
    try {
      await work()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : fallback)
    }
  }

  const canConfirm = Boolean(confirmationToken && !pending && !unavailable && copy.reviewable && policyFound
    && grantReady && change?.status === 'pending')
  const confirm = (password = currentPassword, entry = verification) => {
    if (!change || !confirmationToken || !canConfirm || invalid(entry)) return
    void runAction(async () => {
      if (sso && !verification) {
        await challenge.start()
        return
      }
      await confirmChange.mutateAsync({
        accessChangeId: change.accessChangeId,
        confirmationToken,
        ...(sso && entry ? { ssoVerification: entry }
          : change.requiresFreshVerification ? { currentPassword: password } : {}),
      })
      onConfirmed?.(change.change)
      close()
    }, t('review.confirmFailed'))
  }

  const reject = () => {
    if (!change || !confirmationToken) return
    void runAction(async () => {
      await rejectChange.mutateAsync({ accessChangeId: change.accessChangeId, confirmationToken })
      close()
    }, t('review.rejectFailed'))
  }

  const confirmLabel = challenge.sending ? t('review.sending')
    : sso && !verification ? t('review.sendCode') : copy.action
  const resend = () => void runAction(challenge.start, t('review.resendFailed'))
  return { t, changeQuery, change, confirm, reject, close, error, currentPassword, setCurrentPassword, pending,
    sso, verification, setVerification, twoFactorRequired, policyFound, grantReady, unavailable, revisions, copy,
    canConfirm, confirmLabel, resend, latest, invalid }
}

export const ExecutorAccessChangeDialog = (props: ExecutorAccessChangeDialogProps) => {
  const { confirmationToken, open } = props
  const { t, changeQuery, change, confirm, reject, close, error, currentPassword, setCurrentPassword, pending,
    sso, verification, setVerification, twoFactorRequired, policyFound, unavailable, revisions, copy,
    canConfirm, confirmLabel, resend, invalid } = useComputerAccessReview(props)

  return (
    <ExecutorConfirmationDialog
      confirmationToken={confirmationToken}
      confirmDisabled={!canConfirm || invalid(verification)}
      confirmLabel={confirmLabel}
      confirmPrivate
      currentPassword={currentPassword}
      error={error}
      errorLabel={t('review.loadFailed')}
      loadingLabel={t('review.loading')}
      missingTokenError={t('review.missingAccess')}
      onClose={close}
      onConfirm={() => confirm()}
      onPasswordChange={setCurrentPassword}
      onReject={reject}
      open={open}
      pending={pending}
      query={changeQuery}
      ready={Boolean(change)}
      rejectLabel={t('review.cancelChange')}
      showPassword={Boolean(change?.requiresFreshVerification && !unavailable && !sso)}
      title={copy.title}
    >
      {change ? (
        <>
          <p className="text-sm text-[color:var(--tx2)]">{copy.description}</p>
          <ExecutorGrantedSuite change={change.change} executorId={change.executorId} />
          <ExecutorReviewedPolicy change={change.change} {...(revisions ? { descriptorRevisions: revisions } : {})} />
          {!policyFound ? <FormError>{t('review.permissionsUnavailable')}</FormError> : null}
          {unavailable ? <FormError>{t('review.verificationUnsupported')}</FormError> : null}
          {sso ? (
            <ExecutorSsoVerificationFields
              onChange={setVerification}
              onConfirm={() => confirm()}
              onResend={resend}
              pending={pending}
              twoFactorRequired={twoFactorRequired}
              verification={verification}
            />
          ) : null}
        </>
      ) : null}
    </ExecutorConfirmationDialog>
  )
}

export type ExecutorPromotionDialogProps = {
  confirmationToken: string | null
  onClose: () => void
  open: boolean
  promotionId: string
}

export const usePromotionReview = ({
  confirmationToken,
  onClose,
  open,
  promotionId,
}: ExecutorPromotionDialogProps) => {
  const { t, i18n } = useTranslation('executors')
  const promotionQuery = useExecutorWorkspacePromotion(open ? promotionId : undefined)
  const promotion = promotionQuery.data
  const confirmPromotion = useConfirmExecutorWorkspacePromotion()
  const rejectPromotion = useRejectExecutorWorkspacePromotion()
  const [currentPassword, setCurrentPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const sso = promotion?.verificationMethod === 'sso_code'
  const unavailable = promotion?.verificationMethod === 'unavailable'
  const challenge = useExecutorSsoChallenge({ promotionId }, confirmationToken, sso)
  const { verification, setVerification, twoFactorRequired } = challenge
  const pending = confirmPromotion.isPending || rejectPromotion.isPending || challenge.sending

  const close = () => {
    setCurrentPassword('')
    challenge.reset()
    setError(null)
    onClose()
  }

  const runAction = async (work: () => Promise<void>, fallback: string) => {
    setError(null)
    try {
      await work()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : fallback)
    }
  }

  const canConfirm = Boolean(promotion && confirmationToken && !pending && !unavailable
    && !challenge.incomplete(verification))
  const confirm = () => {
    if (!promotion || !confirmationToken || !canConfirm) return
    void runAction(async () => {
      if (sso && !verification) {
        await challenge.start()
        return
      }
      await confirmPromotion.mutateAsync({
        confirmationToken,
        promotionId: promotion.promotionId,
        ...(sso && verification ? { ssoVerification: verification } : { currentPassword }),
      })
      close()
    }, sso && !verification ? t('review.resendFailed') : t('review.promoteFailed'))
  }
  const reject = () => {
    if (!promotion || !confirmationToken || pending) return
    void runAction(async () => {
      await rejectPromotion.mutateAsync({ confirmationToken, promotionId: promotion.promotionId })
      close()
    }, t('review.rejectPromotionFailed'))
  }
  const confirmLabel = challenge.sending ? t('review.sending')
    : sso && !verification ? t('review.sendCode') : t('review.confirmPromotion')
  const resend = () => void runAction(challenge.start, t('review.resendFailed'))
  return { t, i18n, promotionQuery, promotion, close, confirm, reject, error, pending, currentPassword,
    setCurrentPassword, sso, unavailable, canConfirm, confirmLabel, resend, verification, setVerification,
    twoFactorRequired }
}

export const ExecutorPromotionDialog = (props: ExecutorPromotionDialogProps) => {
  const { confirmationToken, open } = props
  const { t, i18n, promotionQuery, promotion, close, confirm, reject, error, pending, currentPassword,
    setCurrentPassword, sso, unavailable, canConfirm, confirmLabel, resend, verification, setVerification,
    twoFactorRequired } = usePromotionReview(props)
  return (
    <ExecutorConfirmationDialog
      confirmationToken={confirmationToken}
      confirmDisabled={!canConfirm}
      confirmLabel={confirmLabel}
      confirmPrivate
      currentPassword={currentPassword}
      description={t('review.promotionDescription')}
      error={error}
      errorLabel={t('review.promotionLoadFailed')}
      loadingLabel={t('review.promotionLoading')}
      missingTokenError={t('review.missingPromotion')}
      onClose={close}
      onConfirm={confirm}
      onPasswordChange={setCurrentPassword}
      onReject={reject}
      open={open}
      pending={pending}
      query={promotionQuery}
      ready={Boolean(promotion)}
      rejectLabel={t('review.reject')}
      showPassword={promotion?.verificationMethod === 'password'}
      title={t('review.promotionTitle')}
    >
      {promotion ? (
        <>
          <p className="text-xs text-[color:var(--tx3)]">
            {t('review.promotionSummary', {
              count: promotion.changeCount,
              expires: new Date(promotion.expiresAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language),
            })}
          </p>
          <code className="block overflow-x-auto rounded bg-[color:var(--overlay-weak)] p-2 text-xs text-[color:var(--tx2)]">
            {promotion.manifestDigest}
          </code>
          {unavailable ? <FormError>{t('review.verificationUnsupported')}</FormError> : null}
          {sso ? (
            <ExecutorSsoVerificationFields
              onChange={setVerification}
              onConfirm={confirm}
              onResend={resend}
              pending={pending}
              twoFactorRequired={twoFactorRequired}
              verification={verification}
            />
          ) : null}
        </>
      ) : null}
    </ExecutorConfirmationDialog>
  )
}
