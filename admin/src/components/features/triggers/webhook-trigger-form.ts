import { isUntrustedInput, UntrustedInputSettingsSchema, SentryWebhookSettingsSchema, type SentryWebhookSettings } from '@nessie/schemas'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { triggerText } from '../../../lib/trigger-text'
import type { BuildSubmitResult, TriggerFormState } from './trigger-config'

export type WebhookFormState = {
  source: 'generic' | 'sentry' | 'repository' | 'untrusted'
  intake?: { categories: string; crm?: { objectType: string; titleField: string; categoryField: string } }
  settings: SentryWebhookSettings
}

export const getDefaultWebhookState = (): WebhookFormState => ({ source: 'generic', settings: {
  organizationSlug: '', mode: 'new_issues', projectId: '', boardId: '', bugTypeId: '',
  routes: [{ projectSlug: '', epicId: '' }],
} })

export const webhookStateFromConfig = (config: Record<string, unknown>): WebhookFormState => {
  if (isUntrustedInput(config)) {
    const parsed = UntrustedInputSettingsSchema.safeParse(config.untrustedInput)
    return { ...getDefaultWebhookState(), source: 'untrusted',
      intake: { categories: parsed.data?.categories.join(', ') ?? '', crm: parsed.data?.crm } }
  }
  if (config.repositorySource) return { ...getDefaultWebhookState(), source: 'repository' }
  const parsed = SentryWebhookSettingsSchema.safeParse(config.sentry)
  return parsed.success ? { source: 'sentry', settings: parsed.data } : getDefaultWebhookState()
}

/** The secret is an ephemeral argument: it is never part of the locally persisted trigger draft. */
export const buildWebhookSubmitPayload = (
  form: TriggerFormState, mode: 'create' | 'edit', _trigger?: AgentTriggerRecord, secret?: string,
): BuildSubmitResult => {
  const webhook = form.webhook ?? getDefaultWebhookState()
  const base = { name: form.name.trim(), description: form.description.trim() || undefined, enabled: form.enabled }
  if (webhook.source === 'repository') return { error: triggerText('repository.connect') }
  if (webhook.source === 'untrusted') {
    if (form.targetKind !== 'agent') return { error: triggerText('intake.invalid') }
    if (mode === 'edit') return { payload: base }
    const settings = UntrustedInputSettingsSchema.safeParse({
      categories: webhook.intake?.categories.split(','),
      ...(webhook.intake?.crm ? { crm: webhook.intake.crm } : {}),
    })
    if (!settings.success) return { error: triggerText('intake.invalid') }
    return { payload: { ...base, visibility: 'private', config: { untrustedInput: settings.data } } }
  }
  if (webhook.source === 'generic') return { payload: base }
  const parsed = SentryWebhookSettingsSchema.safeParse(webhook.settings)
  if (!parsed.success || form.targetKind !== 'agent') return { error: triggerText('sentry.invalid') }
  if (mode === 'create' && (!secret || secret.trim().length < 16)) {
    return { error: triggerText('sentry.secretRequired') }
  }
  return { payload: { ...base, config: { sentry: parsed.data },
    ...(secret ? { webhookSigningSecret: secret.trim() } : {}) } }
}
