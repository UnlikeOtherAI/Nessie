import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OUTREACH_PROVIDER_CATEGORIES,
  type MessageTemplate,
  type MessageTemplateVariant,
  type OutreachProviderCategory,
} from '@nessie/schemas'

import { useSubmitWhatsAppVariant } from '../../../../facades/comms-outreach-templates/hooks'
import { useCommsEndpoints } from '../../../../facades/comms/hooks'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { languageName } from '../LanguagePicker'
import { useTemplateRefusal } from './template-errors'

/**
 * Submit for approval: Meta reviews every WhatsApp wording a business sends
 * outside a customer's 24-hour window. The person says what kind of message
 * it is — Meta's category decides what it may say and what it costs — and,
 * when the team has more than one WhatsApp number, which number's account
 * holds it. The answer arrives by itself, usually within minutes.
 */
export const SubmitForApprovalDialog = ({ onClose, template, variant }: {
  onClose: () => void
  template: MessageTemplate
  variant: MessageTemplateVariant
}) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const refusal = useTemplateRefusal()
  const submit = useSubmitWhatsAppVariant()
  const endpoints = useCommsEndpoints()
  const formId = useId()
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
    <Dialog
      description={t('submit.lead')}
      dismissDisabled={submit.isPending}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={submit.isPending} onClick={onClose}
            type="button">{t('actions.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={submit.isPending || !chosen}
            form={formId} type="submit">
            {submit.isPending ? t('submit.sending') : t('submit.send')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      title={t('submit.title', { language: languageName(variant.language, i18n.language) })}
    >
      <form className="grid gap-4 pt-3" id={formId} noValidate onSubmit={send}>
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
        {channels.length === 1 ? <p className="text-sm text-[color:var(--tx2)]">
          {t('submit.channel')}: {channels[0]?.label} · {channels[0]?.address}
        </p> : endpoints.data ? <p className="text-sm text-[color:var(--tx2)]">{t('submit.noChannel')}</p> : null}
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}
