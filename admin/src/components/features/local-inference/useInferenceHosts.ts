import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useLocalInferenceHostAction,
  useLocalInferenceCapacity,
  useLocalInferenceHosts,
  type LocalInferenceHost,
} from '../../../facades/local-inference/hooks'
import { useExecutors } from '../../../facades/executors/hooks'
import { localCliWithdrawnWords, localCliWordValues } from './local-cli-words'

export function useInferenceHosts({ executorId, hostId, role = 'local_weights' }: {
  executorId?: string; hostId?: string; role?: LocalInferenceHost['role']
}) {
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

  return { t, hosts, action, capacity, actionError, setActionError, revokeTarget, setRevokeTarget, sourceWords,
    computerName, cliValues, hostCopy, hostName, availabilityLabel, performHostAction, visibleHosts }
}
