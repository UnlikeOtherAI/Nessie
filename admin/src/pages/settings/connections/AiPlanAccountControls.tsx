import { useState } from 'react'

import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { FormError } from '../../../components/shared/FormActions'
import {
  useDisconnectModelSubscription,
  useModelSubscriptionProviders,
  useModelSubscriptions,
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
  const subscriptions = useModelSubscriptions()
  const providers = useModelSubscriptionProviders()
  const disconnect = useDisconnectModelSubscription()
  const [relinking, setRelinking] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const subscription = (subscriptions.data ?? []).find((row) => row.id === subscriptionId)
  const provider = (providers.data?.providers ?? []).find((option) => option.key === subscription?.provider)
  if (!subscription) return null

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {provider ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => setRelinking(true)}
            type="button"
          >
            Link it again
          </button>
        ) : null}
        <button
          className="admin-button admin-button-danger admin-button-compact"
          disabled={disconnect.isPending}
          onClick={() => setConfirming(true)}
          type="button"
        >
          Disconnect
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
        body="Agents set to run on this subscription will stop until you reconnect it or choose another model."
        confirmLabel="Disconnect"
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
        title={`Disconnect ${subscription.displayName}?`}
      />
    </div>
  )
}
