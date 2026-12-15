import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useRef, useState, type FormEvent } from 'react'
import { MessageSquarePlus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsEndpoint } from '@nessie/schemas'
import { useStartEmailConversation, useStartSmsConversation } from '../../../facades/comms/hooks'
import { draftKey, useDraft } from '../../../hooks/useDraft'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { emptyReplyDraft, reviveReplyDraft, type ReplyDraft } from './reply-draft-state'
import {
  ComposerAttachButton as CommsAttachButton,
  useDraftComposerAttachments as useCommsReplyFiles,
} from '../channels/DraftComposerAttachments'
import { useEmailComposerMedia } from './useEmailComposerMedia'
import { ComposerAttachments } from '../channels/ComposerAttachments'
import { EmailComposer } from '../../shared/email-composer/EmailComposer'
import { emailMediaProblems, useEmailMediaCheck } from '../../shared/email-composer/use-email-media-check'
import { ComposerSignature } from '../email-signatures/ComposerSignature'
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
  const media = useEmailComposerMedia()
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
  const mediaReview = useEmailMediaCheck(isEmail ? media.check : undefined, draft.draft.body, start.error)
  const sending = useRef(false)
  const edit = (field: 'to' | 'subject' | 'body', value: string) => {
    setExistingConversation('')
    draft.setDraft((current) => ({ ...current, [field]: value, creditRefused: undefined }))
    if (start.error) start.reset()
  }
  const send = async () => {
    if (sending.current || mediaReview.blocked) return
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
      // A definitive refusal can use a fresh key once the person corrects the draft.
      if ((isEmail && emailMediaProblems(error).length) || isSmsCreditRefusal(error)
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
  const fix = (field: 'to' | 'subject' | 'body') => (value: string) => {
    setFieldErrors((current) => ({ ...current, [field]: undefined }))
    edit(field, value)
  }
  const senderControl = senders.length > 1 ? (
    <Select aria-label={t(lane + '.from')} className={isEmail ? 'email-composer-input' : undefined} disabled={busy}
      onChange={(event) => choose(event.target.value)} value={sender.id}>
      {senders.map((row) => <option key={row.id} value={row.id}>{row.label} · {row.address}</option>)}
    </Select>
  ) : null
  return <form className="grid gap-4" noValidate onSubmit={submit}>
    {isEmail ? <>
      <EmailComposer
        attachments={<ComposerAttachments attachments={files} disabled={busy} />}
        body={{ error: fieldErrors.body, label: t('newEmail.message'), maxLength: 100_000, onChange: fix('body'),
          value: draft.draft.body }}
        disabled={busy}
        media={media}
        mediaReview={mediaReview}
        fields={[
          { key: 'from', label: t('newEmail.from'), value: sender.address, control: senderControl ?? undefined },
          { key: 'to', label: mailT('compose.to'), value: draft.draft.to, onChange: fix('to'), error: fieldErrors.to,
            inputType: 'email', maxLength: 320, required: true },
          { key: 'subject', label: t('newEmail.subject'), value: draft.draft.subject, onChange: fix('subject'),
            error: fieldErrors.subject, maxLength: 500, required: true },
        ]}
        signature={sender.mailboxConnectionId
          ? <ComposerSignature accountId={`mailbox:${sender.mailboxConnectionId}`} address={sender.address} /> : null}
        testId="new-email-composer"
      />
      <div className="flex flex-wrap items-center gap-3">
        <CommsAttachButton disabled={busy} files={files} />
        <span className="text-xs text-[color:var(--tx3)]">{t('newEmail.messageHelp')}</span>
      </div>
    </> : <>
      <FormField label={t(lane + '.from')} required>
        {senderControl ?? <p>{sender.address}</p>}
      </FormField>
      <FormField error={fieldErrors.to} label={t(lane + '.to')} help={t('newSms.toHelp')} required>
        <Input autoComplete="tel" disabled={busy} inputMode="tel" maxLength={32}
          onChange={(event) => fix('to')(event.target.value)} required type="tel" value={draft.draft.to} />
      </FormField>
      <FormField error={fieldErrors.body} label={t(lane + '.message')} help={t(lane + '.messageHelp')} required>
        <Textarea disabled={busy} maxLength={1600}
          onChange={(event) => fix('body')(event.target.value)} required rows={5} value={draft.draft.body} />
      </FormField>
    </>}
    {creditRefusal ? <BillingRecoveryNotice sms /> : <FormError>{start.error
      && !emailMediaProblems(start.error).length ? t(code === 'SEND_KEY_REUSED' ? 'newEmail.changed'
      : isEmail && ['NOT_FOUND', 'FORBIDDEN', 'REPLY_UNAVAILABLE'].includes(code) ? 'newEmail.unavailable'
        : !isEmail && smsRefusals[code] ? smsRefusals[code] : lane + '.failed') : ''}</FormError>}
    {existingConversation && <p role="status">{t('newSms.existingSaved')} <Link className="admin-link"
      onClick={close} to={`/comms/conversations/${encodeURIComponent(existingConversation)}`
        + `?endpoint=${encodeURIComponent(sender.id)}`}>{t('newSms.openExisting')}</Link></p>}
    <FormActions>
      <button className="admin-button admin-button-secondary" disabled={busy} onClick={close}
        type="button">{t(lane + '.cancel')}</button>
      <button className="admin-button admin-button-primary" disabled={busy || filesNotReady || !sender.canReply
        || mediaReview.blocked || Boolean(existingConversation)}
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
    <Dialog dismissDisabled={busy} onClose={close} open={open} size={lane === 'newEmail' ? 'lg' : undefined}
      title={t(lane + '.title')}>
      {open && <FirstMessageForm key={sender.id} sender={sender} senders={senders} choose={setEndpointId}
        close={close} busy={busy} onBusy={setBusy} />}
    </Dialog>
  </>
}
