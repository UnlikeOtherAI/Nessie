import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../../components/primitives/Button'
import { ConfirmMutationDialog } from '../../../components/shared/ConfirmMutationDialog'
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
                {model.model}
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
        <Button
          compact
          disabled={refresh.isPending || subscription.status !== 'active'}
          onClick={() => {
            setError(null)
            refresh.mutate(subscription.id, { onError: (cause) => setError(cause.message) })
          }}
        >
          {t(refresh.isPending ? 'subscription.refreshingModels' : 'subscription.refreshModels')}
        </Button>
        {provider ? (
          <Button compact onClick={() => setRelinking(true)}>{t('subscription.link')}</Button>
        ) : null}
        <Button compact disabled={disconnect.isPending} onClick={() => setConfirming(true)} variant="danger">
          {t('subscription.disconnect')}
        </Button>
      </div>
      <FormError>{error}</FormError>
      {relinking && provider ? (
        <ModelSubscriptionLinkDialog
          onClose={() => setRelinking(false)}
          provider={provider}
          subscriptionId={subscription.id}
        />
      ) : null}
      <ConfirmMutationDialog
        body={t('subscription.disconnectBody')}
        confirmLabel={t('subscription.disconnect')}
        errorFallback="Could not disconnect."
        mutation={disconnect}
        onClose={() => setConfirming(false)}
        onSuccess={onDisconnected}
        open={confirming}
        title={t('subscription.disconnectTitle', { provider: subscription.displayName })}
        variables={confirming ? subscription.id : null}
      />
    </div>
  )
}
