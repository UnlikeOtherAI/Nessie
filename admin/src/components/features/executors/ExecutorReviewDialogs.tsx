import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import type { ExecutorSsoVerification } from '@nessie/schemas'
import type { ExecutorDescriptorRevisionView } from '../../../facades/executors/local-mcp'
import {
  useConfirmExecutorAccessChange,
  useConfirmExecutorWorkspacePromotion,
  useExecutorAccessChange,
  useExecutorWorkspacePromotion,
  useRejectExecutorAccessChange,
  useRejectExecutorWorkspacePromotion,
  useStartExecutorVerification,
} from '../../../facades/executors/hooks'
import { ExecutorGrantedSuite } from './ExecutorGrantedSuite'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { ExecutorReviewedPolicy } from './ExecutorReviewedPolicy'
import { useAgents } from '../../../facades/agents/hooks'
import { useUsers } from '../../../facades/users/hooks'
import { executorChangePresentation } from './executor-change-presentation'
import { useExecutorAccess } from '../../../facades/executors/hooks'

/**
 * The two one-time confirmations, as modals.
 *
 * They are reached from more than one place — prepared on the executor's own
 * detail screen, opened from a link that names the change in the query and
 * carries its token in the fragment, and opened in chat by the confirmation
 * card an assistant posts, each of whose presses mints a fresh token for the
 * person pressing it — so both live in components any of those can mount.
 * The token is never put in the address these components control: it arrives
 * as a prop and stays in memory.
 */

type ExecutorAccessChangeDialogProps = {
  accessChangeId: string
  confirmationToken: string | null
  /**
   * The revisions loaded for the executor this change belongs to, where the
   * caller has them. Omitted, the reviewed-policy block renders nothing rather
   * than half of somebody else's descriptor.
   */
  descriptorRevisions?: readonly ExecutorDescriptorRevisionView[]
  onClose: () => void
  /** Told the exact change once it has been applied, before the dialog closes. */
  onConfirmed?: (change: Record<string, unknown>) => void
  open: boolean
}

export const ExecutorAccessChangeDialog = ({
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
  const [currentPassword, setCurrentPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const startVerification = useStartExecutorVerification()
  const [verification, setVerification] = useState<ExecutorSsoVerification | null>(null)
  const [twoFactorRequired, setTwoFactorRequired] = useState(false)
  const pending = confirmChange.isPending || rejectChange.isPending || startVerification.isPending
  useEffect(() => {
    setVerification(null)
    setTwoFactorRequired(false)
    setCurrentPassword('')
    setError(null)
  }, [accessChangeId, open])
  const agents = useAgents({ scope: 'all' })
  const executorAccess = useExecutorAccess(change?.executorId)
  const terms = change?.change ?? {}
  const principal = terms.assignment ?? terms.principal
  const assignment = principal && typeof principal === 'object' ? principal as Record<string, unknown> : {}
  const agentId = typeof terms.agentId === 'string' ? terms.agentId : assignment.agentId
  const personId = terms.kind === 'private_assignment' && assignment.principalKind === 'user'
    && typeof assignment.userId === 'string' ? assignment.userId : undefined
  const users = useUsers(open && Boolean(personId))
  const copy = executorChangePresentation(terms,
    agents.data?.find((agent) => agent.id === agentId)?.name,
    users.data?.find((user) => user.id === personId)?.displayName ?? undefined)
  const sso = change?.requiresFreshVerification && change.verificationMethod === 'sso_code'
  const unavailable = change?.requiresFreshVerification
    && change.verificationMethod !== 'password' && !sso
  const revisions = executorAccess.data?.executorId === change?.executorId
    ? executorAccess.data?.descriptorRevisions : descriptorRevisions
  const policyFound = terms.kind !== 'descriptor_review' || revisions?.some((revision) => revision.revision === terms.revision)
  const latest = [...(revisions ?? [])].sort((a, b) => b.revision - a.revision)[0]
  const grantReady = !(['agent_executor_access', 'agent_executor_grant'].includes(String(terms.kind)) && terms.state === 'allowed')
    || latest?.reviewStatus === 'active'

  const close = () => {
    setCurrentPassword('')
    setVerification(null)
    setError(null)
    onClose()
  }

  const confirm = async () => {
    if (!change || !confirmationToken) return
    setError(null)
    try {
      if (sso && !verification) {
        const challenge = await startVerification.mutateAsync({ accessChangeId, confirmationToken })
        setVerification({ challengeId: challenge.challengeId, code: '' })
        setTwoFactorRequired(challenge.twoFactorRequired)
        return
      }
      await confirmChange.mutateAsync({
        accessChangeId: change.accessChangeId,
        confirmationToken,
        ...(sso && verification ? { ssoVerification: verification }
          : change.requiresFreshVerification ? { currentPassword } : {}),
      })
      onConfirmed?.(change.change)
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('review.confirmFailed'))
    }
  }

  const resend = async () => {
    if (!confirmationToken) return
    setError(null)
    try {
      const challenge = await startVerification.mutateAsync({ accessChangeId, confirmationToken })
      setVerification({ challengeId: challenge.challengeId, code: '' })
      setTwoFactorRequired(challenge.twoFactorRequired)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('review.resendFailed'))
    }
  }

  const reject = async () => {
    if (!change || !confirmationToken) return
    setError(null)
    try {
      await rejectChange.mutateAsync({
        accessChangeId: change.accessChangeId,
        confirmationToken,
      })
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('review.rejectFailed'))
    }
  }

  return (
    <Dialog
      dismissDisabled={pending}
      onClose={close}
      open={open}
      size="lg"
      title={copy.title}
    >
      <QueryState
        className="py-6"
        errorLabel={t('review.loadFailed')}
        loadingLabel={t('review.loading')}
        query={changeQuery}
      >
        {() => change ? (
          <div className="grid gap-3">
            <p className="text-sm text-[color:var(--tx2)]">{copy.description}</p>
            <ExecutorGrantedSuite change={change.change} executorId={change.executorId} />
            <ExecutorReviewedPolicy
              change={change.change}
              {...(revisions ? { descriptorRevisions: revisions } : {})}
            />
            {!policyFound ? <FormError>
              {t('review.permissionsUnavailable')}
            </FormError> : null}
            <FormError>{confirmationToken ? undefined : t('review.missingAccess')}</FormError>
            {unavailable ? <FormError>
              {t('review.verificationUnsupported')}
            </FormError> : null}
            {sso ? <div className="grid gap-3">
              <p className="text-sm text-[color:var(--tx2)]" role="status">
                {verification ? t('review.sentCode')
                  : t('review.verifyDescription')}
              </p>
              {verification ? <>
                <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
                  {t('review.emailCode')}
                  <input
                    autoComplete="one-time-code"
                    autoFocus
                    className="admin-input"
                    inputMode="numeric"
                    maxLength={6}
                    onChange={(event) => setVerification({ ...verification, code: event.target.value.replace(/\s/g, '') })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !pending && /^\d{6}$/.test(verification.code)
                        && (!twoFactorRequired || /^\d{6}$/.test(verification.twoFactorCode ?? ''))) void confirm()
                    }}
                    value={verification.code}
                  />
                </label>
                {twoFactorRequired ? <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
                  {t('review.authenticatorCode')}
                  <input className="admin-input" inputMode="numeric" maxLength={6}
                    onChange={(event) => setVerification({ ...verification, twoFactorCode: event.target.value.trim() })}
                    value={verification.twoFactorCode ?? ''} />
                </label> : null}
                <button className="admin-button admin-button-secondary justify-self-start"
                  disabled={pending} onClick={() => void resend()} type="button">{t('review.resend')}</button>
              </> : null}
            </div> : null}
            {change.requiresFreshVerification && !unavailable && !sso ? (
              <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
                {t('review.currentPassword')}
                <input
                  className="admin-input"
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  type="password"
                  value={currentPassword}
                />
              </label>
            ) : null}
            <FormError>{error}</FormError>
            <FormActions>
              <button
                className="admin-button admin-button-secondary"
                disabled={!confirmationToken || pending}
                onClick={() => void reject()}
                type="button"
              >
                {t('review.cancelChange')}
              </button>
              <button
                className="admin-button admin-button-primary"
                disabled={!confirmationToken || pending || Boolean(unavailable) || !copy.reviewable || !policyFound
                  || !grantReady || change.status !== 'pending' || Boolean(sso && verification
                    && (!/^\d{6}$/.test(verification.code)
                      || (twoFactorRequired && !/^\d{6}$/.test(verification.twoFactorCode ?? ''))))}
                onClick={() => void confirm()}
                type="button"
              >
                {startVerification.isPending ? t('review.sending') : sso && !verification ? t('review.sendCode') : copy.action}
              </button>
            </FormActions>
          </div>
        ) : null}
      </QueryState>
    </Dialog>
  )
}

type ExecutorPromotionDialogProps = {
  confirmationToken: string | null
  onClose: () => void
  open: boolean
  promotionId: string
}

export const ExecutorPromotionDialog = ({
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
  const pending = confirmPromotion.isPending || rejectPromotion.isPending

  const close = () => {
    setCurrentPassword('')
    setError(null)
    onClose()
  }

  const confirm = async () => {
    if (!promotion || !confirmationToken) return
    setError(null)
    try {
      await confirmPromotion.mutateAsync({
        confirmationToken,
        currentPassword,
        promotionId: promotion.promotionId,
      })
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('review.promoteFailed'))
    }
  }

  const reject = async () => {
    if (!promotion || !confirmationToken) return
    setError(null)
    try {
      await rejectPromotion.mutateAsync({ confirmationToken, promotionId: promotion.promotionId })
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('review.rejectPromotionFailed'))
    }
  }

  return (
    <Dialog
      description={t('review.promotionDescription')}
      dismissDisabled={pending}
      onClose={close}
      open={open}
      size="lg"
      title={t('review.promotionTitle')}
    >
      <QueryState
        className="py-6"
        errorLabel={t('review.promotionLoadFailed')}
        loadingLabel={t('review.promotionLoading')}
        query={promotionQuery}
      >
        {() => promotion ? (
          <div className="grid gap-3">
            <p className="text-xs text-[color:var(--tx3)]">
              {t('review.promotionSummary', { count: promotion.changeCount,
                expires: new Date(promotion.expiresAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language) })}
            </p>
            <code className="block overflow-x-auto rounded bg-[color:var(--overlay-weak)] p-2 text-xs text-[color:var(--tx2)]">{promotion.manifestDigest}</code>
            <FormError>{confirmationToken ? undefined : t('review.missingPromotion')}</FormError>
            <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
              {t('review.currentPassword')}
              <input
                className="admin-input"
                onChange={(event) => setCurrentPassword(event.target.value)}
                type="password"
                value={currentPassword}
              />
            </label>
            <FormError>{error}</FormError>
            <FormActions>
              <button
                className="admin-button admin-button-secondary"
                disabled={!confirmationToken || pending}
                onClick={() => void reject()}
                type="button"
              >
                {t('review.reject')}
              </button>
              <button
                className="admin-button admin-button-primary"
                disabled={!confirmationToken || pending}
                onClick={() => void confirm()}
                type="button"
              >
                {t('review.confirmPromotion')}
              </button>
            </FormActions>
          </div>
        ) : null}
      </QueryState>
    </Dialog>
  )
}
