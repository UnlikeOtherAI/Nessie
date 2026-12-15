import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  PROVIDER_LABEL,
  useBoardSourceConnections,
  useDeleteConnection,
  useStartConnection,
} from '../../../facades/board-sources/hooks'
import { Button } from '../../../components/primitives/Button'
import { ConfirmMutationDialog } from '../../../components/shared/ConfirmMutationDialog'
import { FormError } from '../../../components/shared/FormActions'

/**
 * A ticket or code account's own controls, on its page: sign in again, or
 * remove it. Removal is refused, naming the projects, while any project still
 * syncs through it — which the page's Used in lists beforehand, so the refusal
 * is never a surprise. A pasted key is replaced where it was pasted, in a
 * project's connected tools, so only a sign-in reconnects from here.
 */
export const TicketsAccountControls = ({
  connectionId,
  onRemoved,
}: {
  connectionId: string
  onRemoved: () => void
}) => {
  const { t } = useTranslation('settingsConnections')
  const connections = useBoardSourceConnections()
  const start = useStartConnection()
  const remove = useDeleteConnection()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const connection = (connections.data ?? []).find((row) => row.id === connectionId && row.isOwnedByViewer)
  if (!connection) return null
  const name = PROVIDER_LABEL[connection.provider]

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {connection.authMethod === 'oauth' ? (
          <Button
            compact
            disabled={start.isPending}
            onClick={() => {
              setError(null)
              start.mutate(
                { provider: connection.provider, reauthorizeConnectionId: connection.id },
                {
                  onError: (cause) => setError(cause instanceof Error ? cause.message : t('projectTools.connectError')),
                },
              )
            }}
          >
            {t('projectTools.reconnect')}
          </Button>
        ) : null}
        <Button compact onClick={() => setConfirming(true)} variant="danger">
          {t('projectTools.remove')}
        </Button>
      </div>
      <FormError>{error}</FormError>
      <ConfirmMutationDialog
        body={t('projectTools.removeBody')}
        confirmLabel={t('projectTools.remove')}
        errorFallback={t('projectTools.removeError')}
        mutation={remove}
        onClose={() => setConfirming(false)}
        onSuccess={onRemoved}
        open={confirming}
        title={t('projectTools.removeTitle', { provider: name })}
        variables={confirming ? connection.id : null}
      />
    </div>
  )
}
