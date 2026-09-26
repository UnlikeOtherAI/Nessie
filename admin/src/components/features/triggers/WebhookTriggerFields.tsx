import type { AgentTriggerRecord } from '../../../lib/api-client'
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
}: WebhookTriggerFieldsProps) => (
  <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
    <p className="text-sm text-[color:var(--tx2)]">
      Another service starts this trigger by calling Nessie with this trigger’s own key.
      {trigger?.webhookApiKey
        ? ' Open Advanced to copy the address and the key.'
        : ' The key is created when the trigger is saved.'}
    </p>
    <details data-testid="trigger-webhook-advanced">
      <summary className="cursor-pointer text-xs text-[color:var(--tx3)]">Advanced</summary>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <div className="grid gap-1.5 md:col-span-2">
          <label className={fieldLabelClass} htmlFor="trigger-webhook-endpoint">
            Shared endpoint
          </label>
          <input className={readOnlyInput} disabled id="trigger-webhook-endpoint" value={webhookUrl} />
        </div>

        <div className="grid gap-1.5">
          <label className={fieldLabelClass} htmlFor="trigger-webhook-auth-header">
            Auth header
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
            Alternate header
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
            API key
          </label>
          <input
            className={readOnlyInput}
            disabled
            id="trigger-webhook-api-key"
            value={
              trigger?.webhookApiKey ??
              (mode === 'create'
                ? 'Generated automatically after creation'
                : 'Save this trigger to generate an API key')
            }
          />
        </div>
        <p className="text-xs text-[color:var(--tx3)] md:col-span-2">
          Every webhook call goes to this one endpoint; the key says which trigger it starts.
        </p>
      </div>
    </details>
  </section>
)
