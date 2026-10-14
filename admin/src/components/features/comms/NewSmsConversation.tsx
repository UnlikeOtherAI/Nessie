import { useState } from 'react'
import { MessageSquarePlus } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsEndpoint } from '@nessie/schemas'
import { useStartSmsConversation } from '../../../facades/comms/hooks'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'

const refusals: Record<string, string> = {
  ADDRESS_INVALID: 'newSms.addressInvalid', BILLING_SMS_INSUFFICIENT_CREDITS: 'newSms.noCredit',
  PREPAID_UNAVAILABLE: 'newSms.billingUnavailable', REPLY_UNAVAILABLE: 'newSms.unavailable',
}

/**
 * Text a customer first from one of the team's SMS channels (docs/plans/2026-09-28-comms/inbox.md). The send is
 * a reply's; the conversation it opens is the sender's. A number that already has a conversation opens that one.
 */
export const NewSmsConversation = ({ senders }: { senders: CommsEndpoint[] }) => {
  const { t } = useTranslation('comms')
  const navigate = useNavigate()
  const start = useStartSmsConversation()
  const [open, setOpen] = useState(false)
  const [endpointId, setEndpointId] = useState('')
  const [to, setTo] = useState('')
  const [body, setBody] = useState('')
  const [key, setKey] = useState(() => crypto.randomUUID())
  const sender = senders.find((row) => row.id === endpointId) ?? senders[0]
  if (!sender) return null
  const close = () => { setOpen(false); start.reset() }
  // A refusal belongs to what was sent; once the person edits, it no longer describes the form.
  const edit = (set: (value: string) => void) => (value: string) => { set(value); if (start.error) start.reset() }
  const send = () => start.mutate({ endpointId: sender.id, to: to.trim(), body: body.trim(), idempotencyKey: key }, {
    onSuccess: (result) => {
      setOpen(false); setTo(''); setBody(''); setKey(crypto.randomUUID())
      void navigate(`/comms/conversations/${encodeURIComponent(result.conversationId)}`)
    },
    // A refusal decided before sending lets the person correct and try again under a new key.
    onError: (error) => { if (error instanceof ApiClientError && error.status < 500) setKey(crypto.randomUUID()) },
  })
  const code = start.error instanceof ApiClientError ? start.error.code ?? '' : ''
  return <>
    <button aria-label={t('newSms.open')} className="comms-icon-button shrink-0" onClick={() => setOpen(true)}
      disabled={!sender.canReply} title={t(sender.canReply ? 'newSms.open' : 'newSms.unavailable')} type="button">
      <MessageSquarePlus aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
    </button>
    <Dialog dismissDisabled={start.isPending} onClose={close} open={open} title={t('newSms.title')}>
      <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); send() }}>
        {senders.length > 1 && <FormField label={t('newSms.from')} required>
          <Select value={sender.id} onChange={(event) => setEndpointId(event.target.value)}>
            {senders.map((row) => <option key={row.id} value={row.id}>{row.label} · {row.address}</option>)}
          </Select>
        </FormField>}
        {senders.length === 1 && <FormField label={t('newSms.from')}><p>{sender.address}</p></FormField>}
        <FormField label={t('newSms.to')} help={t('newSms.toHelp')} required>
          <Input autoComplete="tel" inputMode="tel" maxLength={32} onChange={(event) => edit(setTo)(event.target.value)}
            required type="tel" value={to} />
        </FormField>
        <FormField label={t('newSms.message')} help={t('newSms.messageHelp')} required>
          <Textarea maxLength={1600} onChange={(event) => edit(setBody)(event.target.value)} required rows={5}
            value={body} />
        </FormField>
        <FormError>{start.error ? t(refusals[code] ?? 'newSms.failed') : ''}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={start.isPending} onClick={close}
            type="button">{t('newSms.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={!to.trim() || !body.trim() || start.isPending}
            type="submit">{t('newSms.send')}</button>
        </FormActions>
      </form>
    </Dialog>
  </>
}
