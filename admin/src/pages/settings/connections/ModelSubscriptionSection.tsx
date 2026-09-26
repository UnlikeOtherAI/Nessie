import type { AccountRecord } from '@nessie/schemas'
import { useState } from 'react'

import { AccountsList } from '../../../components/features/accounts/AccountsList'
import { Dialog } from '../../../components/shared/Dialog'
import { EmptyState } from '../../../components/shared/EmptyState'
import { fieldErrorAria, renderFieldError } from '../../../components/shared/FormFieldError'
import { QueryState } from '../../../components/shared/QueryState'
import {
  useLinkModelSubscription,
  useModelSubscriptionProviders,
  type ModelSubscriptionProviderOption,
} from '../../../facades/subscriptions/hooks'
import { DeviceLinkDialog } from './DeviceLinkDialog'

/**
 * "Your AI plans" — a person links their own consumer AI plan so the agents
 * they own run on it instead of the organisation's credits. The plans are
 * rows of the one accounts list, in its status words; a plan's own controls
 * (link it again, disconnect) are on its account page.
 *
 * Spec: docs/plans/2026-09-02-personal-model-subscriptions.md §2.7.
 */

/**
 * A pasted console key. With `subscriptionId` it links that plan again,
 * which the server refuses if the key belongs to a different account.
 */
export const ModelSubscriptionKeyDialog = ({
  onClose,
  provider,
  subscriptionId,
}: {
  onClose: () => void
  provider: ModelSubscriptionProviderOption
  subscriptionId?: string
}) => {
  const link = useLinkModelSubscription()
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setError(null)
    try {
      await link.mutateAsync({
        apiKey: apiKey.trim(),
        provider: provider.key,
        ...(subscriptionId ? { subscriptionId } : {}),
      })
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That key could not be linked.')
    }
  }

  return (
    <Dialog onClose={onClose} open title={`Link ${provider.displayName}`}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-[color:var(--tx2)]">{provider.termsNote}</p>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-[color:var(--tx1)]">Subscription key</span>
          <input
            autoComplete="off"
            className="admin-input"
            onChange={(event) => {
              setApiKey(event.target.value)
              // The message is a rejected submit, not a per-keystroke check, so
              // it clears on the next edit rather than re-announcing.
              setError(null)
            }}
            placeholder="Paste the key from your provider console"
            spellCheck={false}
            type="password"
            value={apiKey}
            {...fieldErrorAria('subscription-key', error ?? undefined)}
          />
        </label>
        {renderFieldError('subscription-key', error ?? undefined)}
        <div className="flex justify-end gap-2">
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={onClose} type="button">
            Cancel
          </button>
          <button
            className="admin-button admin-button-primary admin-button-compact"
            disabled={apiKey.trim().length < 8 || link.isPending}
            onClick={() => void submit()}
            type="button"
          >
            {link.isPending ? 'Checking…' : 'Link subscription'}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

/** Which dialog a provider gets is the adapter's own declaration: a pasted key, or Nessie's own device sign-in. */
export const ModelSubscriptionLinkDialog = ({
  onClose,
  provider,
  subscriptionId,
}: {
  onClose: () => void
  provider: ModelSubscriptionProviderOption
  subscriptionId?: string
}) => provider.authStrategy === 'oauth_device'
  ? <DeviceLinkDialog onClose={onClose} provider={provider} {...(subscriptionId ? { subscriptionId } : {})} />
  : <ModelSubscriptionKeyDialog onClose={onClose} provider={provider} {...(subscriptionId ? { subscriptionId } : {})} />

export const ModelSubscriptionSection = ({
  accounts,
  loading,
}: {
  accounts: AccountRecord[]
  loading: boolean
}) => {
  const providers = useModelSubscriptionProviders()
  const [linking, setLinking] = useState<ModelSubscriptionProviderOption | null>(null)
  const available = providers.data?.available ?? false
  const linkButtons = (primary: boolean) => (
    // Wraps: the row grows with every adapter that registers, and five
    // already overflow a phone on one line.
    <div className="flex flex-wrap gap-2">
      {(providers.data?.providers ?? []).map((provider) => (
        <button
          className={`admin-button ${primary ? 'admin-button-primary' : 'admin-button-secondary'} admin-button-compact`}
          key={provider.key}
          onClick={() => setLinking(provider)}
          type="button"
        >
          Link {provider.displayName}
        </button>
      ))}
    </div>
  )

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold text-[color:var(--tx1)]">Your AI plans</h2>
        <p className="text-sm text-[color:var(--tx2)]">
          Link a plan you already pay for, and the agents you own can run on it instead of your
          organisation’s credits. Your key is stored securely so your agents can keep working while
          you are away.
        </p>
      </div>
      <QueryState
        errorLabel="Could not check which plans can be linked."
        loadingLabel="Loading plans…"
        query={providers}
      >
        {() => !available ? (
          // Said plainly rather than discovered through a failed link: with no
          // vault there is nowhere safe to keep the credential. A plan linked
          // before stays listed, in its own status words, so nobody loses
          // sight of an account they hold.
          <div className="grid gap-4">
            <EmptyState title="Not available on this deployment">
              Personal subscriptions need a credential vault, which this deployment has not configured.
              Ask an administrator to set one up.
            </EmptyState>
            {accounts.length > 0 ? (
              <AccountsList accounts={accounts} empty={null} label="Your AI plans" loading={loading} />
            ) : null}
          </div>
        ) : (
          <div className="grid gap-4">
            <AccountsList
              accounts={accounts}
              empty={(
                <EmptyState action={linkButtons(true)} title="No personal subscriptions linked">
                  Your agents run on your organisation’s credits until you link one.
                </EmptyState>
              )}
              label="Your AI plans"
              loading={loading}
            />
            {accounts.length > 0 ? linkButtons(false) : null}
          </div>
        )}
      </QueryState>
      {linking ? <ModelSubscriptionLinkDialog onClose={() => setLinking(null)} provider={linking} /> : null}
    </section>
  )
}
