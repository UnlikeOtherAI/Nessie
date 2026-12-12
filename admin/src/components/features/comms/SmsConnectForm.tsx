import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useClientsSmsConnection, useClientsSmsNumbers } from '../../../facades/comms/clients-sms'
import { claimError } from '../../../lib/claimed-errors'
import { ChannelAudiencePicker, type ClientsChannelAudience } from './ChannelAudiencePicker'

export const SmsConnectForm = ({ team, onBack, onConnected }: {
  team: string; onBack: () => void; onConnected: (id: string) => void
}) => {
  const { t } = useTranslation('comms')
  const { t: sms } = useTranslation('sms')
  const [audience, setAudience] = useState<ClientsChannelAudience>('personal')
  const [id, setId] = useState('')
  const numbers = useClientsSmsNumbers(audience)
  const connect = useClientsSmsConnection()
  const options = numbers.data ?? []
  const selected = options.find(row => row.id === id) ?? (options.length === 1 ? options[0] : undefined)
  return <ChannelAudiencePicker team={team} onBack={onBack} locked={connect.isPending}
    onAudienceChange={value => { setAudience(value); setId(''); connect.reset() }}
    disabled={!selected || numbers.isError || connect.isPending}
    onContinue={value => {
      // A refusal shows as the form's own alert below, not the app-wide error.
      if (selected && value === audience) connect.mutate({ audience, id: selected.id, revision: selected.revision },
        { onSuccess: result => onConnected(result.endpointId), onError: claimError })
    }}>
    {numbers.isSuccess && options.length === 0 ? <p>{sms('channel.adminOnly')}</p> : null}
    {options.length > 0 && <label className="grid gap-2">{sms('number')}
      <select className="admin-input" value={selected?.id ?? ''} onChange={event => setId(event.target.value)}>
        <option value="">{t('smsChannel.choose')}</option>
        {options.map(row => <option key={row.id} value={row.id}>{row.address}</option>)}
      </select></label>}
    {(numbers.isError || connect.isError) && <p role="alert">{t('smsChannel.unavailable')}</p>}
  </ChannelAudiencePicker>
}
