import type { AgentTriggerRecord } from '../../../lib/api-client'
import { useTranslation } from 'react-i18next'
import { fieldLabelClass } from './trigger-config'

type WebhookTriggerFieldsProps = {
  mode: 'create' | 'edit'
  trigger?: AgentTriggerRecord
  webhookUrl: string
}

export const WebhookTriggerFields = ({
  mode,
  trigger,
  webhookUrl,
}: WebhookTriggerFieldsProps) => {
  const { t } = useTranslation('triggers')
  return (
  <section className="rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
    <div className="grid gap-4 md:grid-cols-2">
      <div className="grid gap-1.5 md:col-span-2">
        <label className={fieldLabelClass} htmlFor="trigger-webhook-endpoint">
          {t('fields.sharedEndpoint')}
        </label>
        <input
          className="admin-input admin-input-compact admin-input-mono cursor-default opacity-80"
          disabled
          id="trigger-webhook-endpoint"
          value={webhookUrl}
        />
      </div>

      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-webhook-auth-header">
          {t('fields.authHeader')}
        </label>
        <input
          className="admin-input admin-input-compact admin-input-mono cursor-default opacity-80"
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
          className="admin-input admin-input-compact admin-input-mono cursor-default opacity-80"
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
          className="admin-input admin-input-compact admin-input-mono cursor-default opacity-80"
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
    </div>

    <div className="mt-4 rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] px-3 py-3 text-sm text-[color:var(--tx3)]">
      {t('fields.webhookHelp')}
    </div>
  </section>
  )
}
