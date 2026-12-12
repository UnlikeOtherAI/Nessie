import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { customerCommsKeys } from '../../../facades/comms/keys'
import { whatsAppSignup } from '../../../facades/comms/whatsapp'
import { useSessionTeam } from '../../../facades/projects/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { Button } from '../../primitives/Button'
import { FormDialog } from '../../shared/FormDialog'

type Source = { id: string; address: string; teamId: string; provider: 'whatsapp' }
  | { id: string; address: string; teamId: string; provider: 'sms'; revision: number }

export const SharePhoneChannel = ({ source }: { source: Source }) => {
  const { t } = useTranslation('comms')
  const api = useApiClient()
  const cache = useQueryClient()
  const openRoute = useOpenRoute()
  const team = useSessionTeam()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const share = async () => {
    if (busy || team?.id !== source.teamId) return
    setBusy(true)
    setError(null)
    try {
      const result = whatsAppSignup.completed.parse(await api.post(`/api/v1/comms/${source.provider}/share`, {
        address: source.address,
        id: source.id,
        teamId: team.id,
        ...(source.provider === 'sms' ? { revision: source.revision } : {}),
      }))
      await cache.invalidateQueries({ queryKey: customerCommsKeys.all })
      setOpen(false)
      void openRoute(`/comms/accounts/${encodeURIComponent(result.endpointId)}`)
    } catch (cause) {
      const code = typeof cause === 'object' && cause && 'code' in cause ? cause.code : undefined
      setError(code === 'SEND_IN_PROGRESS' ? t('phoneShare.sending')
        : code === 'TEAM_SMS_FUNDING_REQUIRED' ? t('phoneShare.funding') : t('smsChannel.unavailable'))
    } finally { setBusy(false) }
  }
  if (!team || team.id !== source.teamId) return null
  const action = t('phoneShare.action', { team: team.name })
  return (
    <>
      <Button onClick={() => { setError(null); setOpen(true) }}>{action}</Button>
      <FormDialog
        cancelLabel={t('audience.cancel')}
        error={error}
        largeClose={false}
        onClose={() => { if (!busy) setOpen(false) }}
        onSubmit={(event) => { event.preventDefault(); void share() }}
        open={open}
        pending={busy}
        submitLabel={action}
        title={t('audience.shareTitle', { address: source.address, team: team.name })}
      >
        <p>{t(source.provider === 'sms' ? 'phoneShare.sms' : 'phoneShare.consequence', { number: source.address, team: team.name })}</p>
        <p className="text-sm text-[color:var(--tx2)]">{t('phoneShare.private')} {t('phoneShare.oneWay')}</p>
      </FormDialog>
    </>
  )
}
