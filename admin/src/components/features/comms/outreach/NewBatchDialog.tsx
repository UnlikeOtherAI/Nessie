import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { OUTREACH_LIMITS, type OutreachPurpose } from '@nessie/schemas'

import { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import { useCommsEndpoints } from '../../../../facades/comms/hooks'
import { useCreateOutreachBatch, useOutreachTemplates } from '../../../../facades/comms/outreach'
import { Input, Select } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { QueryState } from '../../../shared/QueryState'
import { BatchListChoices } from './BatchListChoices'
import { MessageFields, messageProblem, type MessageValue } from './MessageFields'
import { useOutreachRefusal } from './outreach-errors'
import { outreachChannelOf, sendableEndpoints } from './outreach-model'

const CHANNELS_PATH = '/comms/accounts'

/** New outreach batch: name, channel, list, purpose, and message draft. */
export const NewBatchDialog = ({ initialListId, onClose, onCreated }: {
  initialListId?: string | null
  onClose: () => void
  onCreated: (id: string) => void
}) => {
  const { t } = useTranslation('commsOutreach')
  const { t: common } = useTranslation('common')
  const { t: comms } = useTranslation('comms')
  const refusal = useOutreachRefusal()
  const create = useCreateOutreachBatch()
  const channels = useCommsEndpoints()
  const lists = useContactLists()
  const endpoints = sendableEndpoints(channels.data?.endpoints ?? [])
  const [name, setName] = useState('')
  const firstId = endpoints[0]?.id
  const [endpointId, setEndpointId] = useState<string | undefined>(firstId)
  // A background refresh may change the order or remove a sender. Never silently switch addresses.
  useEffect(() => {
    if (!endpointId && firstId) setEndpointId(firstId)
  }, [endpointId, firstId])
  const [listId, setListId] = useState(initialListId ?? '')
  const [purpose, setPurpose] = useState<OutreachPurpose>('marketing')
  const [message, setMessage] = useState<MessageValue>({ body: '', subject: '', templateId: null })
  const [attempted, setAttempted] = useState(false)
  const [error, setError] = useState('')
  const endpoint = endpoints.find((row) => row.id === endpointId) ?? null
  const channel = endpoint ? outreachChannelOf(endpoint) : null
  const templates = useOutreachTemplates(channel)
  const list = lists.data?.find((row) => row.id === listId)
  const templateReady = !message.templateId
    || (templates.isSuccess && templates.data.some(row => row.id === message.templateId))
  const blocked = !channels.isSuccess || !endpoint || !lists.isSuccess || !templateReady || create.isPending

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (blocked || !endpoint) return
    setAttempted(true)
    if (!name.trim() || !list || messageProblem(message, channel)) return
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
    <FormDialog
      cancelLabel={t('actions.cancel')}
      description={t('new.lead')}
      error={error || null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={create.isPending}
      size="lg"
      submitDisabled={blocked}
      submitLabel={t('new.create')}
      title={t('new.title')}
    >
      <FormField error={attempted && !name.trim() ? common('required') : undefined} help={t('new.nameHelp')}
        label={t('new.name')} required>
        <Input autoFocus disabled={create.isPending} maxLength={OUTREACH_LIMITS.nameCharacters}
          onChange={(event) => setName(event.target.value)} value={name} />
      </FormField>
      <QueryState className="py-2" errorLabel={comms('accounts.error')} loadingLabel={comms('accounts.loading')}
        query={channels} retryLabel={t('new.retryChannels')}>
        {() => endpoints.length === 0 ? (
          <p className="text-sm text-[color:var(--tx2)]">
            {t('new.noChannel')}{' '}
            <Link className="text-[color:var(--lnk)] hover:underline" to={CHANNELS_PATH}>{t('new.noChannelLink')}</Link>
          </p>
        ) : (
          <FormField help={t('new.channelHelp')} label={t('new.channel')} required>
            <Select disabled={create.isPending} onChange={(event) => {
              setEndpointId(event.target.value)
              setMessage((previous) => ({ ...previous, templateId: null }))
            }} value={endpoint?.id ?? ''}>
              {!endpoint && <option disabled value="">{comms('accounts.select')}</option>}
              {endpoints.map((row) => (
                <option key={row.id} value={row.id}>
                  {t('new.channelOption', {
                    channel: t(`channels.${outreachChannelOf(row) ?? 'sms'}`), label: row.label,
                  })}
                </option>
              ))}
            </Select>
          </FormField>
        )}
      </QueryState>
      <BatchListChoices allowEmpty query={lists}>
        {(options) => (
          <FormField error={attempted && !list ? common('required') : undefined} help={t('new.listHelp')}
            label={t('new.list')} required>
            <Select disabled={create.isPending} onChange={(event) => setListId(event.target.value)}
              value={list?.id ?? ''}>{options}</Select>
          </FormField>
        )}
      </BatchListChoices>
      <FormField help={t(`purpose.help.${purpose}`)} label={t('purpose.label')}>
        <Select disabled={create.isPending} onChange={(event) =>
          setPurpose(event.target.value === 'service' ? 'service' : 'marketing')} value={purpose}>
          <option value="marketing">{t('purpose.marketing')}</option>
          <option value="service">{t('purpose.service')}</option>
        </Select>
      </FormField>
      {channel && <MessageFields channel={channel} disabled={create.isPending} endpoint={endpoint} errors={attempted}
        onChange={setMessage} templates={templates} value={message} />}
    </FormDialog>
  )
}
