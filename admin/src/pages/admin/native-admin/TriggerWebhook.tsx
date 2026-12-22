import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getDefaultWebhookState, type WebhookFormState } from '../../../components/features/triggers/webhook-trigger-form'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { pick, textField } from './AdminFields'
import { changeTrigger, type Editor, type TriggerPanel } from './TriggerFields'
import { TriggerSheet } from './TriggerSheet'
import { SentryFields } from './TriggerSentry'

export function WebhookFields(panel: TriggerPanel) {
  const { editor } = panel
  const { t, form, mode, webhookReconnect, signedConversion, signingSecretRejected, isSubmitting,
    savedTrigger, handleSubmit, webhookUrl } = editor
  const { t: common } = useTranslation('common')
  const [invalid, setInvalid] = useState(false)
  const webhook = form.webhook ?? getDefaultWebhookState()
  const items = [...panel.items]
  if (signedConversion) {
    items.push({ id: 'replacement', form: 'signing', kind: 'secret', required: true, limit: 2048,
      label: t('visibility.webhookSigningSecret'), detail: t('visibility.webhookSigningSecretHelp'),
      error: signingSecretRejected ? t('visibility.webhookSigningSecretReused')
        : invalid ? t('sentry.secretRequired') : undefined },
    { id: 'replace', form: 'signing', kind: 'submit', label: common('save'), disabled: isSubmitting,
      run: values => {
        const secret = values.replacement?.trim() ?? ''
        setInvalid(secret.length < 16)
        if (secret.length >= 16) void handleSubmit(undefined, secret)
      } })
  }
  if (webhookReconnect) items.push({ id: 'reconnect', kind: 'notice',
    label: t(webhookReconnect === 'signed' ? 'visibility.webhookSignedReconnect' : 'visibility.webhookReconnect') })
  if (form.targetKind === 'agent' && mode === 'create') {
    items.push(pick('source', t('sentry.source'), webhook.source, [
      { value: 'repository', label: t('repository.name') }, { value: 'untrusted', label: t('intake.name') },
      { value: 'generic', label: t('sentry.generic') }, { value: 'sentry', label: t('sentry.name') },
    ] as const, source => {
      editor.setFormError(null)
      changeTrigger(editor, { webhook: { ...webhook, source } })
    }))
  }
  if (webhook.source === 'sentry') return <SentryFields {...panel} items={items} />
  if (webhook.source === 'untrusted') items.push(...intakeItems(editor, webhook))
  if (webhook.source === 'repository') items.push({ id: 'connect', kind: 'notice', label: t('repository.connect') })
  else {
    const signed = savedTrigger?.hasWebhookSigningSecret === true
    const endpoint = signed ? webhookUrl.replace(/\/webhook$/, '/' + savedTrigger.id + '/webhook') : webhookUrl
    if (!signed) items.push({ id: 'intro', kind: 'notice', label: t('fields.webhookIntro') })
    items.push({ id: 'url', kind: 'code', label: t(signed ? 'facts.endpoint' : 'fields.sharedEndpoint'),
      value: endpoint, copy: common('copy'), copied: common('copied') })
    if (!signed) items.push({ id: 'header', kind: 'row', label: t('fields.authHeader'),
      detail: 'Authorization: Bearer <api-key>' },
    { id: 'alt', kind: 'row', label: t('fields.alternateHeader'), detail: 'X-Nessie-Trigger-Key: <api-key>' },
    { id: 'info', kind: 'notice', label: t('fields.webhookSummary') })
  }
  return <TriggerSheet {...panel} items={items} />
}

function intakeItems(editor: Editor, webhook: WebhookFormState): AdminItem[] {
  const { t, mode } = editor
  const intake = webhook.intake ?? { categories: '' }
  const { crm } = intake
  const locked = mode === 'edit'
  const patch = (values: Partial<typeof intake>) => {
    if (locked) return
    editor.setFormError(null)
    changeTrigger(editor, { webhook: { ...webhook, intake: { ...intake, ...values } } }, true)
  }
  const items: AdminItem[] = [
    { id: 'scope', kind: 'notice', label: t('intake.scope') },
    textField('categories', t('intake.categories'), intake.categories, categories => patch({ categories }),
      { disabled: locked, limit: 400, required: true }),
    { id: 'crm', kind: 'switchRow', label: t('intake.create'), checked: !!crm, run: locked ? undefined
      : () => patch({ crm: crm ? undefined : { objectType: '', titleField: '', categoryField: '' } }) },
  ]
  if (crm) {
    items.push({ id: 'automation', kind: 'notice', label: t('intake.automation') })
    for (const key of ['objectType', 'titleField', 'categoryField'] as const) {
      items.push(textField(key, t('intake.' + key), crm[key], value => patch({ crm: { ...crm, [key]: value } }),
        { disabled: locked, required: true, limit: 63 }))
    }
  }
  return items
}
