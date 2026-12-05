import type { AgentTriggerRecord } from '../../../lib/api-client'
import { useTranslation } from 'react-i18next'
import { fieldLabelClass } from './trigger-config'
import { SentryWebhookFields, type SentryWebhookFieldProps } from './SentryWebhookFields'
import { getDefaultWebhookState } from './webhook-trigger-form'
import { Notice } from '../../primitives/Notice'

type SigningSecretConversion = {
  canSubmit: boolean
  pending: boolean
  rejected: boolean
  secret: string
  setSecret: (secret: string) => void
}

type WebhookTriggerFieldsProps = SentryWebhookFieldProps & {
  conversion?: SigningSecretConversion | null
  mode: 'create' | 'edit'
  reconnect?: 'signed' | 'bearer' | null
  trigger?: AgentTriggerRecord
  webhookUrl: string
}

const readOnlyInput = 'admin-input admin-input-compact admin-input-mono cursor-default opacity-80'

const ReplacementSigningSecret = ({ canSubmit, pending, rejected, secret, setSecret }: SigningSecretConversion) => {
  const { t } = useTranslation('triggers')
  const { t: commonText } = useTranslation('common')
  const inputId = 'trigger-private-signing-secret'
  const helpId = `${inputId}-help`
  const errorId = `${inputId}-error`
  return <div className="grid gap-1.5">
    <label className={fieldLabelClass} htmlFor={inputId}>{t('visibility.webhookSigningSecret')}</label>
    <input aria-describedby={rejected ? `${helpId} ${errorId}` : helpId} aria-invalid={rejected}
      autoComplete="new-password" className="admin-input" disabled={pending} id={inputId} maxLength={2048}
      onChange={event => setSecret(event.target.value)} type="password" value={secret} />
    <p className="text-xs text-[color:var(--tx3)]" id={helpId}>{t('visibility.webhookSigningSecretHelp')}</p>
    {rejected ? <p className="text-xs text-[color:var(--danger-text)]" id={errorId} role="alert">
      {t('visibility.webhookSigningSecretReused')}
    </p> : null}
    <button className="admin-button admin-button-secondary justify-self-start" disabled={!canSubmit || pending}
      type="submit">{commonText('save')}</button>
  </div>
}

/**
 * A webhook in words first; the address, the headers and the key another
 * service needs sit under Advanced (docs/plans/2026-09-26-admin-ux-overhaul.md
 * §9), because a person choosing a trigger reads what it does, and the
 * developer wiring it up opens the fold to copy what it takes.
 */
export const WebhookTriggerFields = ({
  conversion,
  mode,
  reconnect,
  trigger,
  webhookUrl, form, setForm, secret, setSecret,
}: WebhookTriggerFieldsProps) => {
  const { t } = useTranslation('triggers')
  const webhook = form.webhook ?? getDefaultWebhookState()
  return (<div className="grid gap-4">
    {conversion ? <ReplacementSigningSecret {...conversion} /> : null}
    {reconnect ? <Notice data-testid="webhook-private-reconnect" role="status" tone="info">
      {t(reconnect === 'signed' ? 'visibility.webhookSignedReconnect' : 'visibility.webhookReconnect')}
    </Notice> : null}
    {form.targetKind === 'agent' ? <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="webhook-source">{t('sentry.source')}</label>
      <select className="admin-input" id="webhook-source" value={webhook.source} disabled={mode === 'edit'}
        onChange={event => setForm(current => ({ ...current, webhook: {
          ...(current.webhook ?? getDefaultWebhookState()), source: event.target.value as 'generic' | 'sentry',
        } }))}>
        <option value="generic">{t('sentry.generic')}</option><option value="sentry">{t('sentry.name')}</option>
      </select>
    </div> : null}
    {webhook.source === 'sentry' ? <SentryWebhookFields form={form} setForm={setForm} secret={secret}
      setSecret={setSecret} trigger={trigger} webhookUrl={webhookUrl} /> : trigger?.hasWebhookSigningSecret ? (
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-webhook-endpoint">{t('facts.endpoint')}</label>
        <input className="admin-input admin-input-mono" id="trigger-webhook-endpoint" readOnly
          value={webhookUrl.replace(/\/webhook$/, `/${trigger.id}/webhook`)} />
      </div>
    ) : <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
    <p className="text-sm text-[color:var(--tx2)]">
      {t('fields.webhookIntro')}
      {trigger?.webhookApiKey
        ? ` ${t('fields.webhookCopyAdvanced')}`
        : ` ${t('fields.webhookKeyOnSave')}`}
    </p>
    <details data-testid="trigger-webhook-advanced">
      <summary className="cursor-pointer text-xs text-[color:var(--tx3)]">{t('fields.advanced')}</summary>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <div className="grid gap-1.5 md:col-span-2">
          <label className={fieldLabelClass} htmlFor="trigger-webhook-endpoint">
            {t('fields.sharedEndpoint')}
          </label>
          <input className={readOnlyInput} disabled id="trigger-webhook-endpoint" value={webhookUrl} />
        </div>

        <div className="grid gap-1.5">
          <label className={fieldLabelClass} htmlFor="trigger-webhook-auth-header">
            {t('fields.authHeader')}
          </label>
          <input
            className={readOnlyInput}
            disabled
            id="trigger-webhook-auth-header"
            value="Authorization: Bearer <api-key>"
          />
        </div>

        <div className="grid gap-1.5">
          <label className={fieldLabelClass} htmlFor="trigger-webhook-fallback-header">
            {t('fields.alternateHeader')}
          </label>
          <input
            className={readOnlyInput}
            disabled
            id="trigger-webhook-fallback-header"
            value="X-Nessie-Trigger-Key: <api-key>"
          />
        </div>

        <div className="grid gap-1.5 md:col-span-2">
          <label className={fieldLabelClass} htmlFor="trigger-webhook-api-key">
            {t('facts.apiKey')}
          </label>
          <input
            className={readOnlyInput}
            disabled
            id="trigger-webhook-api-key"
            value={
              trigger?.webhookApiKey ??
              (mode === 'create'
                ? t('fields.keyGeneratedAfterCreate')
                : t('fields.saveToGenerateKey'))
            }
          />
        </div>
        <p className="text-xs text-[color:var(--tx3)] md:col-span-2">
          {t('fields.webhookSummary')}
        </p>
      </div>
    </details>
  </section>}
  </div>)
}
