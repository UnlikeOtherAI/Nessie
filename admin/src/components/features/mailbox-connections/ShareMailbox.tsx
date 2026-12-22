import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import { useChangeMailboxShare, useMailboxShareReview, useMailboxShares,
  type PrivateMailSource } from '../../../facades/mailbox-connections/sharing'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Button } from '../../primitives/Button'
import { FormError } from '../../shared/FormActions'
import { FormDialog } from '../../shared/FormDialog'

const failureKey: Record<string, string> = {
  MESSAGE_NOT_RECEIVED: 'delivery', ADDRESS_IN_USE: 'existing', CHALLENGE_UNAVAILABLE: 'unavailable',
  SEND_IN_PROGRESS: 'sendInProgress', SIGN_IN_FAILED: 'loginFailed', SHARE_EXPIRED: 'expired', TEAM_MEMBERSHIP_REQUIRED: 'membershipRequired',
}
export const useShareMailbox = (source: PrivateMailSource, options?: {
  reviewed: boolean; onDismiss: () => void; onPermissions: () => void
}) => {
  const { t } = useTranslation('settingsConnections')
  const { search } = useLocation()
  const navigate = useOpenRoute()
  const consent = useAuthorizeCommsConnection()
  const shares = useMailboxShares()
  const change = useChangeMailboxShare()
  const [open, setOpen] = useState(() => !options?.reviewed && new URLSearchParams(search).get('reviewChannel') === 'team')
  const [password, setPassword] = useState('')
  const [failed, setFailed] = useState('')
  const review = useMailboxShareReview(source, open)
  const checked = review.data
  const pending = shares.data?.requests.find(row =>
    row.own && row.sourceKind === source.kind && row.sourceId === source.id)
  const team = shares.data?.teamName
  const busy = change.isPending || consent.isPending
  const dismiss = () => {
    setOpen(false)
    setPassword('')
    setFailed('')
    change.reset()
    options?.onDismiss()
  }
  const showError = (error: unknown) => {
    const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : ''
    setFailed(failureKey[code] ?? 'failed')
  }
  const cancel = async () => {
    if (busy) return
    try {
      if (pending) await change.mutateAsync({ action: 'cancel', id: pending.id })
      dismiss()
    } catch (error) { showError(error) }
  }
  const showChannel = (id: string) => {
    dismiss()
    void navigate(`/comms/accounts/${encodeURIComponent(id)}`)
  }
  const confirm = async (entered = password) => {
    if (!checked || busy || review.isError || !team) return
    setFailed('')
    try {
      if (checked.endpointId) return showChannel(checked.endpointId)
      if (source.kind === 'gmail' && !checked.canShare) {
        if (!checked.consent?.length) {
          dismiss()
          if (options) options.onPermissions()
          else requestAnimationFrame(() => document.getElementById('google-mail-permissions')?.focus())
          return
        }
        const address = new URL(window.location.href)
        address.searchParams.set('reviewChannel', 'team')
        await consent.authorize({ provider: 'google', connectionId: source.id, loginHint: checked.address,
          capabilities: checked.consent, returnTo: address.href })
        await review.refetch()
        return
      }
      if (source.kind === 'mailbox' && !pending) {
        if (!entered) return
        await change.mutateAsync({ action: 'stage', source, password: entered })
        setPassword('')
        return
      }
      if (pending && !pending.verified) {
        await change.mutateAsync({ action: 'verify', id: pending.id })
        return
      }
      const result = await change.mutateAsync(source.kind === 'gmail' ? { action: 'google', id: source.id, review: checked }
        : { action: 'approve', id: pending!.id })
      if (result) showChannel(result.endpointId)
    } catch (error) { showError(error) }
  }
  const needsPassword = checked && !checked.endpointId && source.kind === 'mailbox' && !pending
  const action = checked?.endpointId ? 'openChannel' : source.kind === 'gmail' && !checked?.canShare ? (checked?.consent?.length ? 'googleConsent' : 'permissions')
    : needsPassword ? 'verifyStart' : pending && !pending.verified ? 'check' : 'enable'
  return { t, team, allowed: shares.data?.canApprove, open, setOpen, failed, cancel, confirm, busy, review, checked,
    pending, needsPassword, password, setPassword, action }
}

export const ShareMailbox = ({ source }: { source: PrivateMailSource }) => {
  const { t, team, allowed, open, setOpen, failed, cancel, confirm, busy, review, checked,
    pending, needsPassword, password, setPassword, action } = useShareMailbox(source)
  if (!team || !allowed) return null
  return (
    <>
      <Button compact onClick={() => setOpen(true)}>{t('mailShare.start', { team })}</Button>
      <FormDialog
        cancelLabel={t('mailboxTransfer.cancel')}
        error={failed ? t(`mailShare.${failed}`) : null}
        largeClose={false}
        onClose={() => void cancel()}
        onSubmit={(event: FormEvent) => { event.preventDefault(); void confirm() }}
        open={open}
        pending={busy}
        submitDisabled={!checked || review.isError || Boolean(needsPassword && !password)}
        submitLabel={t(`mailShare.${action}`, { team })}
        title={checked ? t('mailShare.title', { address: checked.address, team }) : t('mailShare.start', { team })}
      >
        {review.isError ? <FormError>{t('mailShare.failed')}</FormError> : !checked ? <p role="status">{t('page.accountListLoading')}</p>
          : checked.endpointId ? <p>{t('mailShare.alreadyShared', { address: checked.address, team })}</p>
            : <>
              <p>{t('mailShare.audience', { address: checked.address, team })}</p>
              <p>{t('mailShare.retention')} {t('mailShare.oneWay')}</p>
              {source.kind === 'gmail' && <p>{t('mailShare.googleScope')}</p>}
              {pending && !pending.verified && <p role="status">{t('mailShare.sent', { address: checked.address })}</p>}
              {needsPassword && <label className="grid gap-1">{t('mailShare.password')}
                <input autoComplete="new-password" className="admin-input" maxLength={1024}
                  onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
              </label>}
            </>}
      </FormDialog>
    </>
  )
}
