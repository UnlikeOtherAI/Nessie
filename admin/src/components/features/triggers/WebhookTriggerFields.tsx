import type { AgentTriggerRecord } from '../../../lib/api-client'
import { useTranslation } from 'react-i18next'
import { fieldLabelClass } from './trigger-config'

type WebhookTriggerFieldsProps = {
  mode: 'create' | 'edit'
  trigger?: AgentTriggerRecord
  webhookUrl: string
}

const readOnlyInput = 'admin-input admin-input-compact admin-input-mono cursor-default opacity-80'

/**
 * A webhook in words first; the address, the headers and the key another
 * service needs sit under Advanced (docs/plans/2026-09-26-admin-ux-overhaul.md
 * §9), because a person choosing a trigger reads what it does, and the
 * developer wiring it up opens the fold to copy what it takes.
 */
export const WebhookTriggerFields = ({
  mode,
  trigger,
  webhookUrl,
}: WebhookTriggerFieldsProps) => {
  const { t } = useTranslation('triggers')
  return (
  <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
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
  </section>
)

}
