import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OUTREACH_PROVIDER_CATEGORIES,
  type MessageTemplate,
  type MessageTemplateVariant,
  type OutreachProviderCategory,
} from '@nessie/schemas'

import { useSubmitWhatsAppVariant } from '../../../../facades/comms-outreach-templates/hooks'
import { useCommsEndpoints } from '../../../../facades/comms/hooks'
import { Select } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { languageName } from '../LanguagePicker'
import { useTemplateRefusal } from './template-errors'

/** Submit a WhatsApp template variant to Meta for approval. */
export const SubmitForApprovalDialog = ({ onClose, template, variant }: {
  onClose: () => void
  template: MessageTemplate
  variant: MessageTemplateVariant
}) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const refusal = useTemplateRefusal()
  const submit = useSubmitWhatsAppVariant()
  const endpoints = useCommsEndpoints()
  const [category, setCategory] = useState<OutreachProviderCategory>(
    template.purpose === 'marketing' ? 'marketing' : 'utility')
  const channels = (endpoints.data?.endpoints ?? []).filter((endpoint) =>
    endpoint.provider === 'whatsapp' && endpoint.whatsAppTemplateSender !== false && endpoint.status === 'active')
  const [endpointId, setEndpointId] = useState('')
  const chosen = channels.find((channel) => channel.id === endpointId)?.id ?? channels[0]?.id
  const [error, setError] = useState('')

  const send = (event: FormEvent) => {
    event.preventDefault()
    if (!chosen) return
    setError('')
    submit.mutateAsync({ id: template.id, input: { category, endpointId: chosen }, variantId: variant.id })
      .then(onClose)
      .catch((failure: unknown) => setError(refusal(failure, t('submit.failed'))))
  }

  return (
    <FormDialog
      cancelLabel={t('actions.cancel')}
      description={t('submit.lead')}
      error={error || null}
      onClose={onClose}
      onSubmit={send}
      open
      pending={submit.isPending}
      pendingLabel={t('submit.sending')}
      submitDisabled={!chosen}
      submitLabel={t('submit.send')}
      title={t('submit.title', { language: languageName(variant.language, i18n.language) })}
    >
      <blockquote className="whitespace-pre-wrap border-l-2 border-[color:var(--sep)] pl-3 text-sm text-[color:var(--tx2)]">
        {variant.body}
      </blockquote>
      <FormField help={t(`submit.categoryHelp.${category}`)} label={t('submit.category')}>
        <Select onChange={(event) => setCategory(event.target.value as OutreachProviderCategory)} value={category}>
          {OUTREACH_PROVIDER_CATEGORIES.map((value) => (
            <option key={value} value={value}>{t(`submit.categories.${value}`)}</option>
          ))}
        </Select>
      </FormField>
      {channels.length > 1 ? (
        <FormField help={t('submit.channelHelp')} label={t('submit.channel')}>
          <Select onChange={(event) => setEndpointId(event.target.value)} value={chosen}>
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>{`${channel.label} · ${channel.address}`}</option>
            ))}
          </Select>
        </FormField>
      ) : null}
      {channels.length === 1 ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {t('submit.channel')}: {channels[0]?.label} · {channels[0]?.address}
        </p>
      ) : endpoints.data ? <p className="text-sm text-[color:var(--tx2)]">{t('submit.noChannel')}</p> : null}
    </FormDialog>
  )
}
