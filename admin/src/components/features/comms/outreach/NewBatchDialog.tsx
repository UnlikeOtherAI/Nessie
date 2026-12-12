import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { OUTREACH_LIMITS, type CommsContactList, type CommsEndpoint, type OutreachPurpose } from '@nessie/schemas'

import { useCreateOutreachBatch, useOutreachTemplates } from '../../../../facades/comms/outreach'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { MessageFields, messageProblem, type MessageValue } from './MessageFields'
import { useOutreachRefusal } from './outreach-errors'
import { outreachChannelOf } from './outreach-model'

/** Admin › Phone numbers and Email addresses are where a channel is connected. */
const CHANNELS_PATH = '/comms/accounts'

/**
 * New batch: a name for the team, the channel it goes out on, the list it goes
 * to, what it is for, and the message. It is saved as a draft; nothing goes
 * until the person reviews it on its page and presses Send.
 */
export const NewBatchDialog = ({ endpoints, initialListId, lists, onClose, onCreated }: {
  /** The channels the reader may send on (`sendableEndpoints`). */
  endpoints: readonly CommsEndpoint[]
  initialListId?: string | null
  lists: readonly CommsContactList[]
  onClose: () => void
  onCreated: (id: string) => void
}) => {
  const { t } = useTranslation('commsOutreach')
  const { t: common } = useTranslation('common')
  const refusal = useOutreachRefusal()
  const create = useCreateOutreachBatch()
  const formId = useId()
  const [name, setName] = useState('')
  // Nothing chosen yet means the first channel, once the channels are in.
  const [chosenEndpoint, setEndpointId] = useState<string | null>(null)
  const endpointId = chosenEndpoint ?? endpoints[0]?.id ?? ''
  const [listId, setListId] = useState(initialListId ?? '')
  const [purpose, setPurpose] = useState<OutreachPurpose>('marketing')
  const [message, setMessage] = useState<MessageValue>({ body: '', subject: '', templateId: null })
  const [attempted, setAttempted] = useState(false)
  const [error, setError] = useState('')
  const endpoint = endpoints.find((row) => row.id === endpointId) ?? null
  const channel = endpoint ? outreachChannelOf(endpoint) : null
  const templates = useOutreachTemplates(channel)
  const list = lists.find((row) => row.id === listId) ?? null
  const ready = Boolean(name.trim() && endpoint && list && !messageProblem(message, channel))

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!ready || !endpoint || !list) return
    setError('')
    create.mutateAsync({
      audience: { kind: 'list', listId: list.id },
      endpointId: endpoint.id,
      name: name.trim(),
      purpose,
      ...(message.templateId ? { templateId: message.templateId } : {
        body: message.body,
        ...(channel === 'email' ? { subject: message.subject.trim() } : {}),
      }),
    }).then((batch) => onCreated(batch.id)).catch((failure: unknown) => setError(refusal(failure, t('new.failed'))))
  }

  return (
    <Dialog
      description={t('new.lead')}
      dismissDisabled={create.isPending}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={create.isPending} onClick={onClose} type="button">
            {t('actions.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={create.isPending || endpoints.length === 0}
            form={formId} type="submit">
            {t('new.create')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      size="lg"
      title={t('new.title')}
    >
      <form className="grid gap-4 pt-3" id={formId} noValidate onSubmit={submit}>
        <FormField error={attempted && !name.trim() ? common('required') : undefined} help={t('new.nameHelp')}
          label={t('new.name')} required>
          <Input autoFocus maxLength={OUTREACH_LIMITS.nameCharacters} onChange={(event) => setName(event.target.value)}
            value={name} />
        </FormField>
        {endpoints.length === 0 ? (
          <p className="text-sm text-[color:var(--tx2)]">
            {t('new.noChannel')}{' '}
            <Link className="text-[color:var(--lnk)] hover:underline" to={CHANNELS_PATH}>{t('new.noChannelLink')}</Link>
          </p>
        ) : (
          <FormField help={t('new.channelHelp')} label={t('new.channel')} required>
            <Select onChange={(event) => {
              setEndpointId(event.target.value)
              // A template is worded per channel: the one chosen for the last channel may have nothing for this one.
              setMessage((previous) => ({ ...previous, templateId: null }))
            }} value={endpointId}>
              {endpoints.map((row) => (
                <option key={row.id} value={row.id}>
                  {t('new.channelOption', { channel: t(`channels.${outreachChannelOf(row) ?? 'sms'}`), label: row.label })}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <FormField error={attempted && !list ? common('required') : undefined} help={t('new.listHelp')}
          label={t('new.list')} required>
          <Select onChange={(event) => setListId(event.target.value)} value={list ? list.id : ''}>
            <option value="">{t('new.chooseList')}</option>
            {lists.map((row) => (
              <option key={row.id} value={row.id}>{t('new.listOption', { name: row.name, people: row.count })}</option>
            ))}
          </Select>
        </FormField>
        <FormField help={t(`purpose.help.${purpose}`)} label={t('purpose.label')}>
          <Select onChange={(event) => setPurpose(event.target.value === 'service' ? 'service' : 'marketing')} value={purpose}>
            <option value="marketing">{t('purpose.marketing')}</option>
            <option value="service">{t('purpose.service')}</option>
          </Select>
        </FormField>
        <MessageFields channel={channel} endpoint={endpoint} errors={attempted} onChange={setMessage}
          templates={templates.data ?? []} value={message} />
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}
