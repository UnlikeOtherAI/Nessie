import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useSessionTeam } from '../../../facades/projects/hooks'
import { customerCommsKeys } from '../../../facades/comms/keys'
import { whatsAppSignup } from '../../../facades/comms/whatsapp'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { Dialog } from '../../shared/Dialog'
import { FormActions } from '../../shared/FormActions'

type Source = { id: string; address: string; teamId: string; provider: 'whatsapp' } |
  { id: string; address: string; teamId: string; provider: 'sms'; revision: number }

export const SharePhoneChannel = ({ source }: { source: Source }) => {
  const { t } = useTranslation('comms')
  const api = useApiClient()
  const cache = useQueryClient()
  const openRoute = useOpenRoute()
  const team = useSessionTeam()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const share = async () => {
    if (busy || team?.id !== source.teamId) return
    setBusy(true)
    setError('')
    try {
      const result = whatsAppSignup.completed.parse(await api.post('/api/v1/comms/' + source.provider + '/share',
        { id: source.id, address: source.address, teamId: team.id, ...(source.provider === 'sms' ? { revision: source.revision } : {}) }))
      await cache.invalidateQueries({ queryKey: customerCommsKeys.all })
      setOpen(false)
      void openRoute('/comms/accounts/' + encodeURIComponent(result.endpointId))
    } catch (cause) {
      const code = typeof cause === 'object' && cause && 'code' in cause ? cause.code : undefined
      setError(code === 'SEND_IN_PROGRESS' ? t('phoneShare.sending')
        : code === 'TEAM_SMS_FUNDING_REQUIRED' ? t('phoneShare.funding') : t('smsChannel.unavailable'))
    } finally { setBusy(false) }
  }
  if (!team || team.id !== source.teamId) return null
  const action = t('phoneShare.action', { team: team.name })
  return <>
    <button type="button" className="admin-button admin-button-secondary"
      onClick={() => { setError(''); setOpen(true) }}>{action}</button>
    <Dialog open={open} title={t('audience.shareTitle', { address: source.address, team: team.name })}
      onClose={() => { if (!busy) setOpen(false) }}>
      <p>{t(source.provider === 'sms' ? 'phoneShare.sms' : 'phoneShare.consequence', { number: source.address, team: team.name })}</p>
      <p className="mt-3 text-sm text-[color:var(--tx2)]">{t('phoneShare.private')} {t('phoneShare.oneWay')}</p>
      {error && <p role="alert">{error}</p>}
      <FormActions className="mt-5">
        <button type="button" className="admin-button admin-button-secondary" disabled={busy}
          onClick={() => setOpen(false)}>{t('audience.cancel')}</button>
        <button type="button" className="admin-button admin-button-primary" disabled={busy}
          onClick={() => void share()}>{action}</button>
      </FormActions>
    </Dialog>
  </>
}
