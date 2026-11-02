import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useRef, useState, type FormEvent } from 'react'
import { MessageSquarePlus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsEndpoint } from '@nessie/schemas'
import { useStartEmailConversation, useStartSmsConversation } from '../../../facades/comms/hooks'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { emptyReplyDraft, reviveReplyDraft, type ReplyDraft } from './reply-draft-state'
import { CommsAttachButton, useCommsReplyFiles } from './CommsComposerFiles'
import { ComposerAttachments } from '../channels/ComposerAttachments'
import { BillingRecoveryNotice } from '../billing/BillingRecoveryNotice'
import { isSmsCreditRefusal } from '../../../facades/sms/errors'

type FirstDraft = ReplyDraft & { to: string; subject: string; creditRefused?: true }
const emptyDraft = (): FirstDraft => ({ ...emptyReplyDraft(), to: '', subject: '' })
const reviveDraft = (value: unknown): FirstDraft | null => {
  const reply = reviveReplyDraft(value)
  if (!reply || typeof value !== 'object' || !value || !('to' in value) || !('subject' in value)
    || typeof value.to !== 'string' || typeof value.subject !== 'string') return null
  return { ...reply, to: value.to, subject: value.subject,
    ...('creditRefused' in value && value.creditRefused === true ? { creditRefused: true as const } : {}) }
}
const smsRefusals: Record<string, string> = {
  ADDRESS_INVALID: 'newSms.addressInvalid',
  PREPAID_UNAVAILABLE: 'newSms.billingUnavailable', REPLY_UNAVAILABLE: 'newSms.unavailable',
}

const FirstMessageForm = ({ sender, senders, choose, close, busy, onBusy }: {
  sender: CommsEndpoint; senders: CommsEndpoint[]; choose: (id: string) => void; close: () => void;
  busy: boolean; onBusy: (busy: boolean) => void
}) => {
  const { t } = useTranslation('comms')
  const { t: commonT } = useTranslation('common')
  const { t: mailT } = useTranslation('mailConnections')
  const navigate = useOpenRoute()
  const sms = useStartSmsConversation()
  const email = useStartEmailConversation()
  const isEmail = sender.provider === 'email'
  const lane = isEmail ? 'newEmail' : 'newSms'
  const start = isEmail ? email : sms
  const [initial] = useState(emptyDraft)
  const [existingConversation, setExistingConversation] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ to?: string; subject?: string; body?: string }>({})
  const draft = useDraft<FirstDraft>(draftKey('comms-first-message', sender.id), {
    initial, revive: reviveDraft,
    isEmpty: (value) => !value.to && !value.subject && !value.body && !value.attachments?.length,
  })
  const files = useCommsReplyFiles(draft)
  const sending = useRef(false)
  const edit = (field: 'to' | 'subject' | 'body', value: string) => {
    setExistingConversation('')
    draft.setDraft((current) => ({ ...current, [field]: value, creditRefused: undefined }))
    if (start.error) start.reset()
  }
  const send = async () => {
    if (sending.current) return
    sending.current = true; onBusy(true)
    const input = { endpointId: sender.id, to: draft.draft.to.trim(), body: draft.draft.body,
      idempotencyKey: draft.draft.idempotencyKey }
    try {
      await draft.flush()
      const result = isEmail ? await email.mutateAsync({ ...input, subject: draft.draft.subject,
        attachmentIds: files.attachmentIds }) : await sms.mutateAsync(input)
      if (result.existing && !result.messageId) {
        setExistingConversation(result.conversationId)
        return
      }
      await draft.clear(); draft.setDraft(emptyDraft()); files.clearStaged(); close()
      void navigate(`/comms/conversations/${encodeURIComponent(result.conversationId)}`
        + `?endpoint=${encodeURIComponent(sender.id)}`)
    } catch (error) {
      // Only an invalid address or rejected credit reservation proves no ambiguous send must be replayed.
      if (isSmsCreditRefusal(error)
        || error instanceof ApiClientError && error.code === 'ADDRESS_INVALID') {
        draft.setDraft((current) => ({ ...current, idempotencyKey: crypto.randomUUID(),
          creditRefused: isSmsCreditRefusal(error) ? true : undefined }))
        await draft.flush()
      }
    } finally { sending.current = false; onBusy(false) }
  }
  const code = start.error instanceof ApiClientError ? start.error.code ?? '' : ''
  const creditRefusal = !isEmail && (isSmsCreditRefusal(start.error) || draft.draft.creditRefused === true)
  const filesNotReady = isEmail && (files.isUploading || files.staged.some((file) => file.status === 'error'))
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const address = event.currentTarget.querySelector<HTMLInputElement>('input[type="email"]')
    const errors = {
      ...(!draft.draft.to.trim() ? { to: commonT('required') }
        : isEmail && address?.validity.typeMismatch ? { to: mailT('setup.validEmail') } : {}),
      ...(isEmail && !draft.draft.subject.trim() ? { subject: commonT('required') } : {}),
      ...(!draft.draft.body.trim() ? { body: commonT('required') } : {}),
    }
    setFieldErrors(errors)
    if (!Object.keys(errors).length) void send()
  }
  return <form className="grid gap-4" noValidate onSubmit={submit}>
    <FormField label={t(lane + '.from')} required>
      {senders.length > 1 ? <Select disabled={busy} value={sender.id} onChange={(event) => choose(event.target.value)}>
        {senders.map((row) => <option key={row.id} value={row.id}>{row.label} · {row.address}</option>)}
      </Select> : <p>{sender.address}</p>}
    </FormField>
    <FormField error={fieldErrors.to} label={t(lane + '.to')} help={isEmail ? undefined : t('newSms.toHelp')} required>
      <Input autoComplete={isEmail ? 'email' : 'tel'} disabled={busy} inputMode={isEmail ? 'email' : 'tel'}
        maxLength={isEmail ? 320 : 32} onChange={(event) => { setFieldErrors((current) => ({ ...current, to: undefined })); edit('to', event.target.value) }}
        required type={isEmail ? 'email' : 'tel'} value={draft.draft.to} />
    </FormField>
    {isEmail && <FormField error={fieldErrors.subject} label={t('newEmail.subject')} required>
      <Input disabled={busy} maxLength={500} onChange={(event) => { setFieldErrors((current) => ({ ...current, subject: undefined })); edit('subject', event.target.value) }}
        required value={draft.draft.subject} />
    </FormField>}
    <FormField error={fieldErrors.body} label={t(lane + '.message')} help={t(lane + '.messageHelp')} required>
      <Textarea disabled={busy} maxLength={isEmail ? 100_000 : 1600}
        onChange={(event) => { setFieldErrors((current) => ({ ...current, body: undefined })); edit('body', event.target.value) }} required rows={5} value={draft.draft.body} />
    </FormField>
    {isEmail && <><ComposerAttachments attachments={files} disabled={busy} />
      <div><CommsAttachButton disabled={busy} files={files} /></div></>}
    {creditRefusal ? <BillingRecoveryNotice sms /> : <FormError>{start.error ? t(code === 'SEND_KEY_REUSED' ? 'newEmail.changed'
      : isEmail && ['NOT_FOUND', 'FORBIDDEN', 'REPLY_UNAVAILABLE'].includes(code) ? 'newEmail.unavailable'
        : !isEmail && smsRefusals[code] ? smsRefusals[code] : lane + '.failed') : ''}</FormError>}
    {existingConversation && <p role="status">{t('newSms.existingSaved')} <Link className="admin-link"
      onClick={close} to={`/comms/conversations/${encodeURIComponent(existingConversation)}`
        + `?endpoint=${encodeURIComponent(sender.id)}`}>{t('newSms.openExisting')}</Link></p>}
    <FormActions>
      <button className="admin-button admin-button-secondary" disabled={busy} onClick={close}
        type="button">{t(lane + '.cancel')}</button>
      <button className="admin-button admin-button-primary" disabled={busy || filesNotReady || !sender.canReply
        || Boolean(existingConversation)}
        type="submit">{t(lane + '.send')}</button>
    </FormActions>
  </form>
}

/** Compose from the selected account, including an empty inbox; one form for email and SMS. */
export const NewCommsConversation = ({ senders }: { senders: CommsEndpoint[] }) => {
  const { t } = useTranslation('comms')
  const [open, setOpen] = useState(false)
  const [endpointId, setEndpointId] = useState('')
  const [busy, setBusy] = useState(false)
  const sender = senders.find((row) => row.id === endpointId) ?? senders[0]
  if (!sender) return null
  const lane = sender.provider === 'email' ? 'newEmail' : 'newSms'
  const label = senders.some((row) => row.provider !== sender.provider) ? t('newMessage') : t(lane + '.open')
  const close = () => setOpen(false)
  return <>
    <button aria-label={label} className="comms-icon-button shrink-0" onClick={() => setOpen(true)}
      disabled={!sender.canReply} title={sender.canReply ? label : t('newEmail.unavailable')} type="button">
      <MessageSquarePlus aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
    </button>
    <Dialog dismissDisabled={busy} onClose={close} open={open} title={t(lane + '.title')}>
      {open && <FirstMessageForm key={sender.id} sender={sender} senders={senders} choose={setEndpointId}
        close={close} busy={busy} onBusy={setBusy} />}
    </Dialog>
  </>
}
