import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  useLocalInferenceHostAction,
  useLocalInferenceCapacity,
  useLocalInferenceHosts,
  type LocalInferenceHost,
} from '../../../facades/local-inference/hooks'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { QueryState } from '../../shared/QueryState'

type LocalInferenceHostStatusProps = {
  /** Use the shared blocking confirmation when this surface is in a dialog. */
  confirmInDialog?: boolean
  /** Restricts the shared controls to one paired executor when it is known. */
  executorId?: string
  /** A task set selects one authorized processor host, not every own machine. */
  hostId?: string
  /** The owning surface supplies the only useful empty-state doorway. */
  empty: ReactNode
}

/**
 * The one owner-facing status and repair surface for a local Ollama host.
 * Connections passes every own host; an executor detail passes just that
 * executor, so following either doorway reaches the same control and facts.
 */
export const LocalInferenceHostStatus = ({
  executorId, hostId, empty, confirmInDialog = false,
}: LocalInferenceHostStatusProps) => {
  const { t } = useTranslation('settingsConnections')
  const hosts = useLocalInferenceHosts()
  const action = useLocalInferenceHostAction()
  const capacity = useLocalInferenceCapacity()
  const [actionError, setActionError] = useState<string | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<LocalInferenceHost | null>(null)
  const hostCopy = (host: LocalInferenceHost): string => {
    if (host.status === 'revoked') return t('localInference.host.revoked')
    if (host.status === 'needs_rebinding') return t('localInference.host.needsRebinding')
    if (host.resource?.healthReason === 'termination_uncertain') return t('localInference.host.terminationUncertain')
    if (host.resource?.paused ?? host.paused) return t('localInference.host.paused')
    if (host.availability === 'unknown') return t('localInference.host.unknown')
    if (host.availability === 'offline') return t('localInference.host.offline')
    return host.models.length === 0
      ? t('localInference.host.onlineNoModels')
      : t('localInference.host.onlineReady')
  }
  const availabilityLabel = (host: LocalInferenceHost): string => host.availability === 'online'
    ? t('localInference.host.onlineLabel')
    : host.availability === 'offline' ? t('localInference.host.offlineLabel') : t('localInference.host.unknownLabel')

  const performHostAction = (
    hostId: string,
    nextAction: 'pause' | 'resume' | 'revoke',
    onSuccess?: () => void,
  ) => {
    setActionError(null)
    action.mutate(
      { action: nextAction, hostId },
      {
        onError: () => setActionError(t('localInference.host.actionFailed')),
        onSuccess,
      },
    )
  }

  const visibleHosts = (hosts.data?.hosts ?? []).filter((host) =>
    host.role === 'local_weights' && (executorId === undefined || host.executorId === executorId)
      && (hostId === undefined || host.id === hostId),
  )

  return (
    <div className="grid gap-3">
      {actionError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{actionError}</p> : null}
      <QueryState
        errorLabel={t('localInference.host.loadFailed')}
        loadingLabel={t('localInference.host.loading')}
        query={hosts}
      >
        {() => visibleHosts.length ? (
          <div className="divide-y divide-[color:var(--sep)] border-y border-[color:var(--sep)]">
            {visibleHosts.map((host) => (
              <div
                className="flex flex-wrap items-center justify-between gap-3 py-3"
                id={`local-inference-host-${host.id}`}
                key={host.id}
              >
                <div>
                  <p className="text-sm font-medium text-[color:var(--tx)]">
                    {host.transport === 'desktop' ? t('localOllama.desktopLabel') : t('localInference.host.pairedExecutor')} · {availabilityLabel(host)}
                  </p>
                  <p className="mt-1 text-xs text-[color:var(--tx3)]">{hostCopy(host)}</p>
                  {host.resource ? <p className="mt-1 text-xs text-[color:var(--tx3)]">
                    {t('localInference.host.sharedCapacity', { count: host.resource.capacity })}
                  </p> : null}
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  {host.resource ? <FormField label={t('localInference.host.parallelRequests')}>
                    <Select disabled={capacity.isPending} onChange={(event) => {
                      setActionError(null)
                      capacity.mutate({ hostId: host.id, capacity: Number(event.target.value) }, {
                        onError: () => setActionError(t('localInference.host.capacityFailed')),
                      })
                    }} value={host.resource.capacity}>
                      {Array.from({ length: 16 }, (_, index) => index + 1).map((value) =>
                        <option key={value} value={value}>{value}</option>)}
                    </Select>
                  </FormField> : null}
                  {executorId === undefined && host.transport === 'executor' && host.executorId ? (
                    <Link className="admin-button admin-button-secondary" to={`/admin/computers/${host.executorId}`}>
                      {t('localInference.host.openExecutor')}
                    </Link>
                  ) : null}
                  {host.status !== 'revoked' ? (
                    <button
                      className="admin-button admin-button-secondary"
                      disabled={action.isPending || host.resource?.healthReason === 'termination_uncertain'}
                      onClick={() => performHostAction(host.id, (host.resource?.paused ?? host.paused) ? 'resume' : 'pause')}
                      type="button"
                    >
                      {(host.resource?.paused ?? host.paused) ? t('localInference.host.resume') : t('localInference.host.pause')}
                    </button>
                  ) : null}
                  <button
                    className="admin-button admin-button-danger"
                    disabled={action.isPending || host.status === 'revoked'}
                    onClick={() => setRevokeTarget(host)}
                    type="button"
                  >
                    {t('localInference.host.disconnect')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : empty}
      </QueryState>
      <ConfirmDialog
        blocking={confirmInDialog}
        body={t('localInference.host.disconnectBody')}
        confirmLabel={t('localInference.host.disconnect')}
        destructive
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => {
          if (!revokeTarget) return
          performHostAction(revokeTarget.id, 'revoke', () => setRevokeTarget(null))
        }}
        open={revokeTarget !== null}
        pending={action.isPending}
        title={t('localInference.host.disconnectTitle')}
      />
    </div>
  )
}
