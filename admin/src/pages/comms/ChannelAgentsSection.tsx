import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import {
  ClientsResponseModeSchema,
  type ClientsRespondingAgent,
  type ClientsResponseMode,
  type CommsEndpoint,
} from '@nessie/schemas'
import { getTriggerHealthMessage } from '../../components/features/triggers/trigger-presentation'
import { AgentVisibilityPill, agentSelectionLabel } from '../../components/shared/AgentVisibilityPill'
import { QueryState } from '../../components/shared/QueryState'
import {
  useClientsAgentCandidates,
  useClientsRespondingAgent,
  useSetClientsRespondingAgent,
  useStopClientsRespondingAgent,
} from '../../facades/comms/agents'

const MODES = ClientsResponseModeSchema.options

/** A refusal in words, placed under the control that caused it. */
const useAgentRefusal = () => {
  const { t } = useTranslation('comms')
  return (cause: unknown): string => {
    if (cause instanceof ApiClientError) {
      if (cause.code === 'RESPONDER_EXISTS') {
        const details = cause.details as { agentName?: unknown } | undefined
        const name = typeof details?.agentName === 'string' ? details.agentName : null
        return name ? t('agents.responderExists', { agent: name }) : t('agents.responderExistsUnnamed')
      }
      if (cause.code === 'AGENT_NOT_ELIGIBLE') return t('agents.notEligible')
      if (cause.code === 'AGENT_ACCESS_UNAVAILABLE') return t('agents.accessUnavailable')
    }
    return t('agents.changeError')
  }
}

const buttonClass = 'admin-button admin-button-secondary admin-button-compact'

/** The trigger's state in words: answering, stopped by a person, or stopped by its health and why. */
const StateLine = ({ agent }: { agent: ClientsRespondingAgent }) => {
  const { t } = useTranslation('comms')
  if (agent.state === 'live') {
    return (
      <p className="text-xs text-[color:var(--tx2)]" data-agent-state="live">
        {agent.installedBy.authorized ? t('agents.state.live') : t('agents.installerLost')}
      </p>
    )
  }
  const sentence = agent.state === 'paused'
    ? t('agents.state.paused')
    : t('agents.state.stopped', {
      reason: getTriggerHealthMessage({
        healthReason: agent.healthReason ?? undefined, healthDetail: agent.healthDetail ?? undefined,
      }) ?? t('agents.state.stoppedUnknown'),
    })
  return (
    <p className="text-xs text-[color:var(--warning-text)]" data-agent-state={agent.state}>{sentence}</p>
  )
}

/** The agent answering the channel now: who, how far it goes alone, its trigger's state, and what can be done. */
const RespondingAgent = ({ agent, endpointId }: { agent: ClientsRespondingAgent; endpointId: string }) => {
  const { t } = useTranslation('comms')
  const save = useSetClientsRespondingAgent(endpointId)
  const stop = useStopClientsRespondingAgent(endpointId)
  const refusal = useAgentRefusal()
  const [error, setError] = useState('')
  const busy = save.isPending || stop.isPending
  const run = async (action: () => Promise<unknown>) => {
    setError('')
    try { await action() } catch (cause) { setError(refusal(cause)) }
  }
  // Turning it back on chooses it again with the same settings: the person
  // who presses it becomes the one whose standing each wake re-checks.
  const turnBackOn = () => void run(() => save.mutateAsync({
    agentId: agent.agentId, mode: agent.mode, instructions: agent.instructions,
  }))
  return (
    <div className="space-y-1 py-3" data-agent-id={agent.agentId} data-testid="responding-agent">
      <div className="flex flex-wrap items-center gap-2">
        <AgentVisibilityPill visibility={agent.visibility} />
        <Link
          className="min-w-0 flex-1 truncate text-sm font-semibold text-[color:var(--tx)] hover:underline"
          to={`/admin/agents/${encodeURIComponent(agent.agentId)}`}
        >
          {agent.name}
        </Link>
        <span className="flex flex-wrap items-center gap-2">
          {agent.state === 'live' ? null : (
            <button className={buttonClass} disabled={busy} onClick={turnBackOn} type="button">
              {t('agents.turnBackOn')}
            </button>
          )}
          {agent.triggerPath ? (
            <Link className={buttonClass} to={agent.triggerPath}>{t('agents.openTrigger')}</Link>
          ) : null}
          {agent.state === 'live' ? (
            <button className={buttonClass} disabled={busy} onClick={() => void run(() => stop.mutateAsync())} type="button">
              {t('agents.stop')}
            </button>
          ) : null}
        </span>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">
        {t(`agents.modes.${agent.mode}`)} · {t(`agents.modeHelp.${agent.mode}`)}
      </p>
      <StateLine agent={agent} />
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}

/** Choose the agent — or keep it and change its mode or instructions — and Save. */
const ChooseAgent = ({ current, endpointId }: { current: ClientsRespondingAgent | null; endpointId: string }) => {
  const { t } = useTranslation('comms')
  const candidates = useClientsAgentCandidates(endpointId, true)
  const save = useSetClientsRespondingAgent(endpointId)
  const refusal = useAgentRefusal()
  const [agentId, setAgentId] = useState(current?.agentId ?? '')
  const [mode, setMode] = useState<ClientsResponseMode>(current?.mode ?? 'suggest')
  const [instructions, setInstructions] = useState(current?.instructions?.general ?? '')
  const [error, setError] = useState('')
  const options = [
    ...(current ? [{ agentId: current.agentId, name: current.name, visibility: current.visibility }] : []),
    ...(candidates.data?.agents ?? []).filter((agent) => agent.agentId !== current?.agentId),
  ]
  const submit = async () => {
    if (!agentId) return
    setError('')
    try {
      const general = instructions.trim()
      await save.mutateAsync({ agentId, mode, instructions: general ? { general } : null })
    } catch (cause) { setError(refusal(cause)) }
  }
  if (candidates.isLoading) return null
  if (candidates.isError) {
    return <p className="text-xs text-[color:var(--danger-text)]" role="alert">{t('agents.candidatesError')}</p>
  }
  if (options.length === 0) {
    return (
      <p className="text-sm text-[color:var(--tx3)]">
        {t('agents.noCandidates')}{' '}
        <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/agents/new">{t('agents.createAgent')}</Link>
      </p>
    )
  }
  return (
    <div className="space-y-2 pt-1" data-testid="choose-responding-agent">
      <div className="flex flex-wrap items-center gap-2">
        {/* `.admin-input` is always 100% wide; its box decides its width. */}
        <div className="min-w-0 flex-[1_1_14rem]">
          <select
            aria-label={t('agents.chooseAgent')}
            className="admin-input"
            onChange={(event) => setAgentId(event.target.value)}
            value={agentId}
          >
            <option value="">{t('agents.chooseAgent')}</option>
            {options.map((agent) => (
              <option key={agent.agentId} value={agent.agentId}>
                {agentSelectionLabel(agent.name, agent.visibility)}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0 flex-[1_1_12rem] sm:flex-none">
          <select
            aria-label={t('agents.mode')}
            className="admin-input"
            onChange={(event) => setMode(event.target.value as ClientsResponseMode)}
            value={mode}
          >
            {MODES.map((option) => <option key={option} value={option}>{t(`agents.modes.${option}`)}</option>)}
          </select>
        </div>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">{t(`agents.modeHelp.${mode}`)}</p>
      <div className="space-y-1">
        <label className="block text-xs font-semibold text-[color:var(--tx2)]" htmlFor={`${endpointId}-agent-instructions`}>
          {t('agents.instructions')}
        </label>
        <textarea
          aria-describedby={`${endpointId}-agent-instructions-help`}
          className="admin-input min-h-[4.5rem]"
          id={`${endpointId}-agent-instructions`}
          maxLength={4000}
          onChange={(event) => setInstructions(event.target.value)}
          value={instructions}
        />
        <p className="text-xs text-[color:var(--tx3)]" id={`${endpointId}-agent-instructions-help`}>
          {t('agents.instructionsHelp')}
        </p>
      </div>
      <div>
        <button
          className="admin-button admin-button-primary admin-button-compact"
          disabled={!agentId || save.isPending}
          onClick={() => void submit()}
          type="button"
        >
          {t('agents.save')}
        </button>
      </div>
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}

/**
 * The agent that answers this channel as the business: one responding agent,
 * whose `clients.customer_message` trigger it is, how far it goes alone, and
 * whether that trigger is on.
 */
export const ChannelAgentsSection = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  const record = useClientsRespondingAgent(endpoint.id, true)
  const roomChannelId = record.data?.roomChannelId ?? endpoint.roomChannelId
  const agent = record.data?.agent ?? null
  return (
    <section aria-labelledby="comms-channel-agents" className="space-y-2 border-t border-[color:var(--sep)] py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-[color:var(--tx)]" id="comms-channel-agents">{t('agents.title')}</h3>
        {roomChannelId ? (
          <Link
            className="text-sm text-[color:var(--lnk)] hover:underline"
            to={`/channels/${encodeURIComponent(roomChannelId)}`}
          >
            {t('agents.openActivity')}
          </Link>
        ) : null}
      </div>
      <p className="text-sm text-[color:var(--tx3)]">{t('agents.intro', { label: endpoint.label })}</p>
      <QueryState errorLabel={t('agents.error')} loadingLabel={t('agents.loading')} query={record}>
        {() => (
          <>
            {agent ? (
              <RespondingAgent agent={agent} endpointId={endpoint.id} />
            ) : (
              <p className="text-sm text-[color:var(--tx3)]">{t('agents.empty')}</p>
            )}
            {/* Keyed on the agent's settings: a save elsewhere starts the chooser from what is stored now. */}
            <ChooseAgent
              current={agent}
              endpointId={endpoint.id}
              key={`${agent?.triggerId ?? 'none'}:${agent?.mode ?? ''}:${agent?.instructions?.general ?? ''}`}
            />
          </>
        )}
      </QueryState>
    </section>
  )
}
