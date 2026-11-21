import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useChangeMailboxShare, useMailboxShares, type PrivateMailSource } from '../../../facades/mailbox-connections/sharing'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'

const failureKey: Record<string, string> = {
  MESSAGE_NOT_RECEIVED: 'delivery', ADDRESS_IN_USE: 'existing', CHALLENGE_UNAVAILABLE: 'unavailable',
  SIGN_IN_FAILED: 'loginFailed', SHARE_EXPIRED: 'expired', TEAM_ADMIN_REQUIRED: 'adminRequired',
}
export const ShareMailbox = ({ source }: { source?: PrivateMailSource }) => {
  const { t } = useTranslation('settingsConnections')
  const shares = useMailboxShares()
  const change = useChangeMailboxShare()
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [failed, setFailed] = useState('')
  const [shared, setShared] = useState(false)
  const close = () => { setOpen(false); setPassword(''); setFailed(''); change.reset() }
  const save = async (input: Parameters<typeof change.mutateAsync>[0]) => {
    setFailed('')
    try {
      await change.mutateAsync(input)
      if (input.action === 'stage') close()
      if (input.action === 'approve') setShared(true)
    } catch (error) {
      const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : ''
      setFailed(failureKey[code] ?? 'failed')
    } finally { change.reset() }
  }
  const data = shares.data
  if (!data || !data.teamName) return null
  const team = data.teamName
  const rows = data.requests.filter((row) => source ? row.sourceKind === source.kind && row.sourceId === source.id
    : data.canApprove && row.verified)
  if (source && !rows.length && !shared) return <>
    <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => setOpen(true)}
      type="button">{t('mailShare.start', { team })}</button>
    <Dialog dismissDisabled={change.isPending} onClose={close} open={open} title={t('mailShare.start', { team })}>
      <form className="grid gap-4" onSubmit={(event) => {
        event.preventDefault()
        if (password) void save({ action: 'stage', source, password })
      }}>
        <p>{t('mailShare.audience', { address: source.address, team })}</p>
        <p>{t('mailShare.retention')}</p>
        {source.kind === 'gmail' && <p>{t('mailShare.appPassword')} {' '}
          <a className="underline" href="https://myaccount.google.com/apppasswords" rel="noopener noreferrer" target="_blank">
            {t('mailShare.googleSettings')}
          </a></p>}
        <label className="grid gap-1">{t('mailShare.password')}
          <input autoComplete="new-password" className="admin-input" maxLength={1024}
            onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
        </label>
        {failed && <FormError>{t(`mailShare.${failed}`)}</FormError>}
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={change.isPending} onClick={close}
            type="button">{t('mailboxTransfer.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={!password || change.isPending}
            type="submit">{t('mailShare.verifyStart')}</button>
        </FormActions>
      </form>
    </Dialog>
  </>
  if (!rows.length && !shared) return null
  return <div className="grid gap-3">
    {rows.map((row) => <div className="grid gap-2" key={row.id}>
      <p>{t(row.verified && data.canApprove ? 'mailShare.audience' : row.verified ? 'mailShare.waiting' : 'mailShare.sent',
        { team, address: row.address })}</p>
      {row.verified && data.canApprove && <p>{t('mailShare.retention')}</p>}
      <div className="flex flex-wrap gap-2">
        {!row.verified && row.own && <button type="button" className="admin-button admin-button-primary"
          disabled={change.isPending} onClick={() => void save({ action: 'verify', id: row.id })}>
          {t('mailShare.check')}</button>}
        {row.verified && data.canApprove && <button type="button" className="admin-button admin-button-primary"
          disabled={change.isPending} onClick={() => void save({ action: 'approve', id: row.id })}>
          {t('mailShare.enable', { team })}</button>}
        {row.own && <button type="button" className="admin-button admin-button-secondary"
          disabled={change.isPending} onClick={() => void save({ action: 'cancel', id: row.id })}>
          {t('mailboxTransfer.cancelRequest')}</button>}
      </div>
    </div>)}
    {failed && <FormError>{t(`mailShare.${failed}`)}</FormError>}
    {shared && <p role="status">{t('mailShare.enabled', { team })}</p>}
  </div>
}
