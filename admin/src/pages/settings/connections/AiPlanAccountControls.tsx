import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { FormError } from '../../../components/shared/FormActions'
import {
  useDisconnectModelSubscription,
  useModelSubscriptionProviders,
  useModelSubscriptions,
  useRefreshSubscriptionModels,
} from '../../../facades/subscriptions/hooks'
import { ModelSubscriptionLinkDialog } from './ModelSubscriptionSection'

/**
 * An AI plan's own controls, on its page: link it again — through the same
 * dialog that linked it, bound to this plan, so a different account is
 * refused — or disconnect it.
 */
export const AiPlanAccountControls = ({
  onDisconnected,
  subscriptionId,
}: {
  onDisconnected: () => void
  subscriptionId: string
}) => {
  const { t } = useTranslation('settingsConnections')
  const subscriptions = useModelSubscriptions()
  const providers = useModelSubscriptionProviders()
  const disconnect = useDisconnectModelSubscription()
  const refresh = useRefreshSubscriptionModels()
  const [relinking, setRelinking] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const subscription = (subscriptions.data ?? []).find((row) => row.id === subscriptionId)
  const provider = (providers.data?.providers ?? []).find((option) => option.key === subscription?.provider)
  if (!subscription) return null

  return (
    <div className="grid gap-2">
      <section className="grid gap-2" aria-label={t('subscription.models')}>
        <h3 className="text-sm font-medium">{t('subscription.models')}</h3>
        <p className="text-sm text-[color:var(--tx2)]">{t('subscription.listingNotice')}</p>
        {subscription.error ? <FormError>{subscription.error}</FormError> : null}
        <ul className="grid gap-2">
          {subscription.models.map((model) => (
            <li className="text-sm" key={model.model}>
              <span className="font-medium">{model.displayName}</span>
              <div className="text-[color:var(--tx2)]">
                {model.model} · {model.contextWindowTokens
                  ? t('subscription.contextTokens', { tokens: model.contextWindowTokens.toLocaleString() })
                  : t('subscription.contextUnknown')}
                {' · '}{t(model.availability === 'listed' ? 'subscription.modelListed'
                  : model.availability === 'unavailable' ? 'subscription.modelUnavailable' : 'subscription.modelUnverified')}
              </div>
              {model.description ? <p className="text-[color:var(--tx2)]">{model.description}</p> : null}
              {model.accessReason ? <p className="text-[color:var(--tx2)]">{model.accessReason}</p> : null}
            </li>
          ))}
        </ul>
        {!subscription.error && subscription.models.length === 0
          ? <p className="text-sm text-[color:var(--tx2)]">{t('subscription.noModels')}</p> : null}
      </section>
      <div className="flex flex-wrap gap-2">
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={refresh.isPending || subscription.status !== 'active'}
          onClick={() => {
            setError(null)
            refresh.mutate(subscription.id, { onError: (cause) => setError(cause.message) })
          }}
          type="button"
        >
          {t(refresh.isPending ? 'subscription.refreshingModels' : 'subscription.refreshModels')}
        </button>
        {provider ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => setRelinking(true)}
            type="button"
          >
            {t('subscription.link')}
          </button>
        ) : null}
        <button
          className="admin-button admin-button-danger admin-button-compact"
          disabled={disconnect.isPending}
          onClick={() => setConfirming(true)}
          type="button"
        >
          {t('subscription.disconnect')}
        </button>
      </div>
      <FormError>{error}</FormError>
      {relinking && provider ? (
        <ModelSubscriptionLinkDialog
          onClose={() => setRelinking(false)}
          provider={provider}
          subscriptionId={subscription.id}
        />
      ) : null}
      <ConfirmDialog
        body={t('subscription.disconnectBody')}
        confirmLabel={t('subscription.disconnect')}
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          disconnect.mutate(subscription.id, {
            onError: (cause) => {
              setError(cause instanceof Error ? cause.message : 'Could not disconnect.')
              setConfirming(false)
            },
            onSuccess: () => {
              setConfirming(false)
              onDisconnected()
            },
          })
        }}
        open={confirming}
        pending={disconnect.isPending}
        title={t('subscription.disconnectTitle', { provider: subscription.displayName })}
      />
    </div>
  )
}
