import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useDisconnectModelSubscription,
  useLinkModelSubscription,
  useModelSubscriptionProviders,
  useModelSubscriptions,
  type ModelSubscription,
  type ModelSubscriptionProviderOption,
} from '../../../facades/subscriptions/hooks'
import { DeviceLinkDialog } from './DeviceLinkDialog'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { Dialog } from '../../../components/shared/Dialog'
import { EmptyState } from '../../../components/shared/EmptyState'
import {
  fieldErrorAria,
  renderFieldError,
} from '../../../components/shared/FormFieldError'
import { QueryState } from '../../../components/shared/QueryState'

/**
 * "{t('subscription.title')}" — a person links their own consumer AI plan
 * (Kimi, GLM today) so the agents they own run on it instead of the
 * organisation's credits.
 *
 * Reuses the status vocabulary of the comms connection cards rather than
 * inventing a second one, and says plainly what linking means: the credential
 * is stored server-side so unattended runs can use it.
 *
 * Spec: docs/plans/2026-09-02-personal-model-subscriptions.md §2.7.
 */

const statusTranslationKey: Record<ModelSubscription['status'], string> = {
  active: 'subscription.connected', disconnected: 'subscription.disconnected',
  error: 'subscription.error', needs_reauthorization: 'subscription.needsReconnect',
}

const STATUS_TONE: Record<ModelSubscription['status'], string> = {
  active: 'var(--ok)',
  disconnected: 'var(--tx3)',
  error: 'var(--danger)',
  needs_reauthorization: 'var(--warning)',
}

const LinkDialog = ({
  onClose,
  provider,
}: {
  onClose: () => void
  provider: ModelSubscriptionProviderOption
}) => {
  const { t } = useTranslation('settingsConnections')
  const link = useLinkModelSubscription()
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setError(null)
    try {
      await link.mutateAsync({ apiKey: apiKey.trim(), provider: provider.key })
      onClose()
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t('subscription.keyError'),
      )
    }
  }

  return (
    <Dialog
      onClose={onClose}
      open
      title={t('subscription.linkTitle', { provider: provider.displayName })}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-[color:var(--tx2)]">{provider.termsNote}</p>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-[color:var(--tx1)]">
            {t('subscription.keyLabel')}
          </span>
          <input
            autoComplete="off"
            className="admin-input"
            onChange={(event) => {
              setApiKey(event.target.value)
              // The message is a rejected submit, not a per-keystroke check, so
              // it clears on the next edit rather than re-announcing.
              setError(null)
            }}
            placeholder={t('subscription.pasteKey')}
            spellCheck={false}
            type="password"
            value={apiKey}
            {...fieldErrorAria('subscription-key', error ?? undefined)}
          />
        </label>
        {renderFieldError('subscription-key', error ?? undefined)}
        <div className="flex justify-end gap-2">
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={onClose}
            type="button"
          >
            {t('subscription.cancel')}
          </button>
          <button
            className="admin-button admin-button-primary admin-button-compact"
            disabled={apiKey.trim().length < 8 || link.isPending}
            onClick={() => void submit()}
            type="button"
          >
            {link.isPending ? t('subscription.checking') : t('subscription.link')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

const SubscriptionCard = ({ subscription }: { subscription: ModelSubscription }) => {
  const { t } = useTranslation('settingsConnections')
  const disconnect = useDisconnectModelSubscription()
  const [confirming, setConfirming] = useState(false)

  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-[color:var(--bd1)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-[color:var(--tx1)]">
            {subscription.displayName}
          </span>
          {subscription.accountLabel ? (
            <span className="text-xs text-[color:var(--tx3)]">
              {subscription.accountLabel}
            </span>
          ) : null}
        </div>
        <span
          className="text-xs font-medium"
          style={{ color: STATUS_TONE[subscription.status] }}
        >
          {t(statusTranslationKey[subscription.status])}
        </span>
      </div>
      {subscription.healthDetail ? (
        <p className="text-xs text-[color:var(--tx3)]">{subscription.healthDetail}</p>
      ) : null}
      <div className="flex justify-end">
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={disconnect.isPending}
          onClick={() => setConfirming(true)}
          type="button"
        >
          {t('subscription.disconnect')}
        </button>
      </div>
      {confirming ? (
        <ConfirmDialog
          body={t('subscription.disconnectBody')}
          confirmLabel={t('subscription.disconnect')}
          destructive
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            void disconnect.mutateAsync(subscription.id).then(() => {
              setConfirming(false)
            })
          }}
          open
          pending={disconnect.isPending}
          title={t('subscription.disconnectTitle', { provider: subscription.displayName })}
        />
      ) : null}
    </div>
  )
}

export const ModelSubscriptionSection = () => {
  const { t } = useTranslation('settingsConnections')
  const providers = useModelSubscriptionProviders()
  const subscriptions = useModelSubscriptions()
  const [linking, setLinking] = useState<ModelSubscriptionProviderOption | null>(null)

  const rows = (subscriptions.data ?? []).filter((row) => row.status !== 'disconnected')
  const available = providers.data?.available ?? false

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold text-[color:var(--tx1)]">
          {t('subscription.title')}
        </h2>
        <p className="text-sm text-[color:var(--tx2)]">
          Link a plan you already pay for, and the agents you own can run on it
          instead of your organisation’s credits. Your key is stored securely so
          your agents can keep working while you are away.
        </p>
      </div>

      <QueryState
        errorLabel={t('subscription.loadError')}
        loadingLabel={t('subscription.loading')}
        query={subscriptions}
      >
        {() => (
          !available ? (
            // Said plainly rather than discovered through a failed link: with no
            // vault there is nowhere safe to keep the credential.
            <EmptyState title={t('subscription.notAvailable')}>{t('subscription.vaultNotice')}</EmptyState>
          ) : rows.length === 0 ? (
            <EmptyState
              action={
                // Wraps: the row grows with every adapter that registers, and
                // five already overflow a phone on one line.
                <div className="flex flex-wrap gap-2">
                  {(providers.data?.providers ?? []).map((provider) => (
                    <button
                      className="admin-button admin-button-primary admin-button-compact"
                      key={provider.key}
                      onClick={() => setLinking(provider)}
                      type="button"
                    >
                      {t('subscription.linkProvider', { provider: provider.displayName })}
                    </button>
                  ))}
                </div>
              }
              title={t('subscription.noneTitle')}
            >
              {t('subscription.noneBody')}
            </EmptyState>
          ) : (
            <div className="grid gap-4">
              {rows.map((subscription) => (
                <SubscriptionCard key={subscription.id} subscription={subscription} />
              ))}
              <div className="flex flex-wrap gap-2">
                {(providers.data?.providers ?? []).map((provider) => (
                  <button
                    className="admin-button admin-button-secondary admin-button-compact"
                    key={provider.key}
                    onClick={() => setLinking(provider)}
                    type="button"
                  >
                    {t('subscription.linkProvider', { provider: provider.displayName })}
                  </button>
                ))}
              </div>
            </div>
          )
        )}
      </QueryState>

      {/* Which dialog a provider gets is the adapter's own declaration: a
          pasted console key, or Nessie's own device-code sign-in. */}
      {linking
        ? linking.authStrategy === 'oauth_device'
          ? <DeviceLinkDialog onClose={() => setLinking(null)} provider={linking} />
          : <LinkDialog onClose={() => setLinking(null)} provider={linking} />
        : null}
    </section>
  )
}
