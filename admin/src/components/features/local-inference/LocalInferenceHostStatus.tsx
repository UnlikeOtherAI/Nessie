import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  useLocalInferenceHostAction,
  useLocalInferenceCapacity,
  useLocalInferenceHosts,
  type LocalInferenceHost,
} from '../../../facades/local-inference/hooks'
import { useExecutors } from '../../../facades/executors/hooks'
import { Disclosure } from '../../shared/Disclosure'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { QueryState } from '../../shared/QueryState'
import { PersonalPlanUsage } from './PersonalPlanUsage'
import { PersonalConnectionModel } from './PersonalConnectionModel'
import { localCliWithdrawnWords, localCliWordValues } from './local-cli-words'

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
  const { t } = useTranslation('settingsConnections')
  const { t: agentT } = useTranslation('agents')
  const hosts = useLocalInferenceHosts()
  // A host is named for the computer it runs on, the name its owner gave it.
  const computers = useExecutors()
  const action = useLocalInferenceHostAction()
  const capacity = useLocalInferenceCapacity()
  const [actionError, setActionError] = useState<string | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<LocalInferenceHost | null>(null)
  const sourceWords = role === 'chatgpt' ? 'localInference.chatgpt'
    : role === 'local_cli' ? 'localInference.cli' : 'localInference.host'
  const computerName = (host: LocalInferenceHost): string | null => computers.isPending ? null
    : computers.data?.find((computer) => computer.id === host.executorId)?.label
      ?? (host.cli ? null : host.displayLabel)
  // A Claude Code or Codex row names its engine; its words carry the engine, computer and provider.
  const cliValues = (host: LocalInferenceHost) => host.cli
    ? localCliWordValues(host.cli.engine, computerName(host) ?? '') : {}
  const hostCopy = (host: LocalInferenceHost): string => {
    if (host.status === 'revoked') return t('localInference.host.revoked')
    if (host.status === 'needs_rebinding') return t('localInference.host.needsRebinding')
    if (host.resource?.healthReason === 'termination_uncertain') return t(`${sourceWords}.terminationUncertain`)
    if (host.resource?.paused ?? host.paused) return t('localInference.host.paused')
    const withdrawn = localCliWithdrawnWords(host, computerName(host) ?? '', t)
    if (withdrawn) return withdrawn
    if (host.availability === 'unknown') return t('localInference.host.unknown')
    if (host.availability === 'offline') return t('localInference.host.offline')
    if (role === 'chatgpt') return host.models.length === 0
      ? t('localInference.personalPlanUnavailable') : agentT('availability.chatgpt.online')
    if (role === 'local_cli') {
      return t(host.models.length === 0 ? 'localInference.cli.notReady' : 'localInference.cli.ready', cliValues(host))
    }
    return host.models.length === 0
      ? t('localInference.host.onlineNoModels')
      : t('localInference.host.onlineReady')
  }
  // Until the computers list answers, the row names nothing rather than the
  // placeholder its host was enrolled with.
  const hostName = (host: LocalInferenceHost): string | null => host.transport === 'desktop'
    ? t('localOllama.desktopLabel')
    : host.role === 'chatgpt' ? host.displayLabel
      : host.cli ? computerName(host) && t('localInference.cli.option', cliValues(host))
      : computerName(host)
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
        onError: () => setActionError(t(`${sourceWords}.actionFailed`)),
        onSuccess,
      },
    )
  }

  const visibleHosts = (hosts.data?.hosts ?? []).filter((host) =>
    host.role === role && (executorId === undefined || host.executorId === executorId)
      && (hostId === undefined || host.id === hostId),
  )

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
