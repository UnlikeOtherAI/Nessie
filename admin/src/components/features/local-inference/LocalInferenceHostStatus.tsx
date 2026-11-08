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
import { LOCAL_CLI_ENGINES, localCliEngineOfModelName } from '@nessie/schemas'
import { PersonalPlanUsage } from './PersonalPlanUsage'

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
  // Claude Code or Codex: the one model its host reports says which and whether it is signed in.
  const cliModel = (host: LocalInferenceHost) => host.models[0]
  const cliEngine = (host: LocalInferenceHost) => localCliEngineOfModelName(cliModel(host)?.name)
  const hostCopy = (host: LocalInferenceHost): string => {
    if (host.status === 'revoked') return t('localInference.host.revoked')
    if (host.status === 'needs_rebinding') return t('localInference.host.needsRebinding')
    if (host.resource?.healthReason === 'termination_uncertain') return t(`${sourceWords}.terminationUncertain`)
    if (host.resource?.paused ?? host.paused) return t('localInference.host.paused')
    if (host.availability === 'unknown') return t('localInference.host.unknown')
    if (host.availability === 'offline') return t('localInference.host.offline')
    if (role === 'chatgpt') return host.models.length === 0
      ? t('localInference.personalPlanUnavailable') : agentT('availability.chatgpt.online')
    if (role === 'local_cli') {
      const engine = cliEngine(host)
      if (!engine) return t('localInference.cli.notInstalled')
      return cliModel(host)?.cliEngineState === 'ready'
        ? t('localInference.cli.ready', { company: LOCAL_CLI_ENGINES[engine].company })
        : t('localInference.cli.signedOut', { program: LOCAL_CLI_ENGINES[engine].program })
    }
    return host.models.length === 0
      ? t('localInference.host.onlineNoModels')
      : t('localInference.host.onlineReady')
  }
  // Until the computers list answers, the row names nothing rather than the
  // placeholder its host was enrolled with.
  const computerName = (host: LocalInferenceHost): string | null => host.transport === 'desktop'
    ? t('localOllama.desktopLabel')
    : computers.isPending ? null
      : computers.data?.find((computer) => computer.id === host.executorId)?.label ?? host.displayLabel
  const hostName = (host: LocalInferenceHost): string | null => {
    if (role !== 'local_cli') return computerName(host)
    if (computers.isPending) return null
    // "Claude Code on Mac mini", or with the account its owner named: "Claude Code · Work on Mac mini".
    // A CLI host is enrolled under its engine's name, so without the computer it is named for the engine alone.
    const engine = cliModel(host)?.displayName ?? host.displayLabel
    const computer = computers.data?.find((candidate) => candidate.id === host.executorId)?.label
    return computer ? t('localInference.cli.name', { engine, computer }) : engine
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
                  {role === 'chatgpt' ? <PersonalPlanUsage /> : null}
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
                      {(host.resource?.paused ?? host.paused) ? t(`${sourceWords}.resume`) : t(`${sourceWords}.pause`)}
                    </button>
                  ) : null}
                  <button
                    className="admin-button admin-button-danger"
                    disabled={action.isPending || host.status === 'revoked'}
                    onClick={() => setRevokeTarget(host)}
                    type="button"
                  >
                    {t(`${sourceWords}.disconnect`)}
                  </button>
                </div>
                {/* How many requests the computer takes at once is rarely changed. */}
                {host.resource ? (
                  <div className="basis-full">
                    <Disclosure label={t('localInference.advanced')}>
                      <FormField label={t('localInference.requestsAtOnce')}
                        {...(role === 'local_weights' ? { help: t('localInference.host.sharedCapacity') } : {})}>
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
        body={t(`${sourceWords}.disconnectBody`)}
        confirmLabel={t(`${sourceWords}.disconnect`)}
        destructive
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => {
          if (!revokeTarget) return
          performHostAction(revokeTarget.id, 'revoke', () => setRevokeTarget(null))
        }}
        open={revokeTarget !== null}
        pending={action.isPending}
        title={t(`${sourceWords}.disconnectTitle`)}
      />
    </div>
  )
}
