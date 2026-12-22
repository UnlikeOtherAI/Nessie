import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { LocalInferenceHost } from '../../../facades/local-inference/hooks'
import { useInferenceHosts } from './useInferenceHosts'
import { Disclosure } from '../../shared/Disclosure'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { QueryState } from '../../shared/QueryState'
import { PersonalPlanUsage } from './PersonalPlanUsage'
import { PersonalConnectionModel } from './PersonalConnectionModel'

type LocalInferenceHostStatusProps = {
  /** Use the shared blocking confirmation when this surface is in a dialog. */
  confirmInDialog?: boolean
  /** Restricts the shared controls to one paired executor when it is known. */
  executorId?: string
  /** A task set selects one authorized processor host, not every own machine. */
  hostId?: string
  role?: LocalInferenceHost['role']
  /** The owning surface supplies the only useful empty-state doorway. */
  empty: ReactNode
}

/**
 * The one owner-facing status and repair surface for an inference host.
 * Connections passes every own host; an executor detail passes just that
 * executor, so following either doorway reaches the same control and facts.
 */
export const LocalInferenceHostStatus = ({
  executorId, hostId, empty, confirmInDialog = false, role = 'local_weights',
}: LocalInferenceHostStatusProps) => {
  const { t, hosts, action, capacity, actionError, setActionError, revokeTarget, setRevokeTarget, sourceWords,
    computerName, cliValues, hostCopy, hostName, availabilityLabel,
      performHostAction, visibleHosts } = useInferenceHosts({ executorId, hostId, role })
  return (
    <div className="grid gap-3">
      {actionError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{actionError}</p> : null}
      <QueryState
        errorLabel={t(`${sourceWords}.loadFailed`)}
        loadingLabel={t(`${sourceWords}.loading`)}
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
                    {[hostName(host), availabilityLabel(host)].filter(Boolean).join(' · ')}
                  </p>
                  <p className="mt-1 text-xs text-[color:var(--tx3)]">{hostCopy(host)}</p>
                  {role === 'chatgpt' ? <>
                    {computerName(host) ? <p className="mt-1 text-xs text-[color:var(--tx3)]">{computerName(host)}</p> : null}
                    <PersonalPlanUsage />
                  </> : null}
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  {executorId === undefined && host.transport === 'executor' && host.executorId ? (
                    <Link className="admin-button admin-button-secondary" to={`/admin/computers/${host.executorId}`}>
                      {t('localInference.openComputer')}
                    </Link>
                  ) : null}
                  {host.status !== 'revoked' ? (
                    <button
                      className="admin-button admin-button-secondary"
                      disabled={action.isPending || host.resource?.healthReason === 'termination_uncertain'}
                      onClick={() => performHostAction(host.id, (host.resource?.paused ?? host.paused) ? 'resume' : 'pause')}
                      type="button"
                    >
                      {t(`${sourceWords}.${(host.resource?.paused ?? host.paused) ? 'resume' : 'pause'}`,
                        cliValues(host))}
                    </button>
                  ) : null}
                  <button
                    className="admin-button admin-button-danger"
                    disabled={action.isPending || host.status === 'revoked'}
                    onClick={() => setRevokeTarget(host)}
                    type="button"
                  >
                    {t(`${sourceWords}.disconnect`, cliValues(host))}
                  </button>
                </div>
                {role === 'chatgpt' && host.status !== 'revoked' ? <PersonalConnectionModel host={host} /> : null}
                {/* How many requests the computer takes at once is rarely changed. */}
                {host.resource ? (
                  <div className="basis-full">
                    <Disclosure label={t('localInference.advanced')}>
                      <FormField label={t('localInference.requestsAtOnce')}
                        {...(role === 'chatgpt' ? {}
                          : { help: t(`${sourceWords}.sharedCapacity`, cliValues(host)) })}>
                        <Select className="max-w-[8rem]" disabled={capacity.isPending} onChange={(event) => {
                          setActionError(null)
                          capacity.mutate({ hostId: host.id, capacity: Number(event.target.value) }, {
                            onError: () => setActionError(t(`${sourceWords}.capacityFailed`)),
                          })
                        }} value={host.resource.capacity}>
                          {Array.from({ length: 16 }, (_, index) => index + 1).map((value) =>
                            <option key={value} value={value}>{value}</option>)}
                        </Select>
                      </FormField>
                    </Disclosure>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : empty}
      </QueryState>
      <ConfirmDialog
        blocking={confirmInDialog}
        body={t(`${sourceWords}.disconnectBody`, revokeTarget ? cliValues(revokeTarget) : {})}
        confirmLabel={t(`${sourceWords}.disconnect`, revokeTarget ? cliValues(revokeTarget) : {})}
        destructive
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => {
          if (!revokeTarget) return
          performHostAction(revokeTarget.id, 'revoke', () => setRevokeTarget(null))
        }}
        open={revokeTarget !== null}
        pending={action.isPending}
        title={t(`${sourceWords}.disconnectTitle`, revokeTarget ? cliValues(revokeTarget) : {})}
      />
    </div>
  )
}
