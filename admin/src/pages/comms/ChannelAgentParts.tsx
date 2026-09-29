import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  ClientsResponseModeSchema,
  type ClientsRespondingAgent,
  type ClientsRespondingAgentInput,
  type ClientsResponseMode,
  type CommsEndpointAgentCandidates,
} from '@nessie/schemas'
import { getTriggerHealthMessage } from '../../components/features/triggers/trigger-presentation'
import { AgentVisibilityPill, agentSelectionLabel } from '../../components/shared/AgentVisibilityPill'

/*
 * One of a Facebook or Instagram channel's agents on its page: who it is, how
 * far it goes alone, its trigger's state and what can be done about it, and
 * the chooser that puts one there. The responding agent answers the
 * channel's customers and the comment agent its public comments; both are
 * one trigger each, drawn by these parts. The words that differ live under
 * each kind's own key prefix in `comms.json`; the rest are shared.
 */

export type ChannelAgentKind = 'responding' | 'comments'

const KINDS = {
  responding: { words: 'agents', testId: 'responding-agent', fieldId: 'agent', replacesAnother: true },
  // The comment agent is stopped before another is chosen: its channel never
  // swaps who speaks in public in passing.
  comments: { words: 'agents.comments', testId: 'comment-agent', fieldId: 'comment-agent', replacesAnother: false },
} as const

/** Both kinds' records and inputs are the same shape; their modes are the same two words. */
export type ChannelAgentSave = UseMutationResult<ClientsRespondingAgent, Error, ClientsRespondingAgentInput>
export type ChannelAgentStop = UseMutationResult<{ stopped: boolean }, Error, void>
export type ChannelAgentCandidates = UseQueryResult<CommsEndpointAgentCandidates>

const MODES = ClientsResponseModeSchema.options

/** A refusal in words, placed under the control that caused it. */
const useAgentRefusal = (kind: ChannelAgentKind) => {
  const { t } = useTranslation('comms')
  const words = KINDS[kind].words
  return (cause: unknown): string => {
    if (cause instanceof ApiClientError) {
      if (cause.code === 'RESPONDER_EXISTS') {
        const details = cause.details as { agentName?: unknown } | undefined
        const name = typeof details?.agentName === 'string' ? details.agentName : null
        return name ? t(`${words}.responderExists`, { agent: name }) : t(`${words}.responderExistsUnnamed`)
      }
      if (cause.code === 'AGENT_NOT_ELIGIBLE') return t(`${words}.notEligible`)
      if (cause.code === 'AGENT_ACCESS_UNAVAILABLE') return t(`${words}.accessUnavailable`)
      if (cause.code === 'RECONNECT_FOR_COMMENTS') return t('agents.comments.needsPermissions')
    }
    return t('agents.changeError')
  }
}

const buttonClass = 'admin-button admin-button-secondary admin-button-compact'

/** The trigger's state in words: answering, stopped by a person, or stopped by its health and why. */
const StateLine = ({ agent, kind }: { agent: ClientsRespondingAgent; kind: ChannelAgentKind }) => {
  const { t } = useTranslation('comms')
  if (agent.state === 'live') {
    return (
      <p className="text-xs text-[color:var(--tx2)]" data-agent-state="live">
        {agent.installedBy.authorized ? t('agents.state.live') : t(`${KINDS[kind].words}.installerLost`)}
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

/** The agent there now: who, how far it goes alone, its trigger's state, and what can be done. */
export const ChannelAgentNow = ({ agent, kind, save, stop }: {
  agent: ClientsRespondingAgent
  kind: ChannelAgentKind
  save: ChannelAgentSave
  stop: ChannelAgentStop
}) => {
  const { t } = useTranslation('comms')
  const refusal = useAgentRefusal(kind)
  const words = KINDS[kind].words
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
    <div className="space-y-1 py-3" data-agent-id={agent.agentId} data-testid={KINDS[kind].testId}>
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
        {t(`${words}.modes.${agent.mode}`)} · {t(`${words}.modeHelp.${agent.mode}`)}
      </p>
      <StateLine agent={agent} kind={kind} />
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}

/**
 * Choose the agent — or keep it and change its mode or instructions — and
 * Save. The comment agent is not swapped while it answers: its chooser keeps
 * it and says to stop it first.
 */
export const ChooseChannelAgent = ({ candidates, current, endpointId, kind, save }: {
  candidates: ChannelAgentCandidates
  current: ClientsRespondingAgent | null
  endpointId: string
  kind: ChannelAgentKind
  save: ChannelAgentSave
}) => {
  const { t } = useTranslation('comms')
  const refusal = useAgentRefusal(kind)
  const { fieldId, replacesAnother, testId, words } = KINDS[kind]
  const agentFixed = !replacesAnother && current?.state === 'live'
  const [agentId, setAgentId] = useState(current?.agentId ?? '')
  const [mode, setMode] = useState<ClientsResponseMode>(current?.mode ?? 'suggest')
  const [instructions, setInstructions] = useState(current?.instructions?.general ?? '')
  const [error, setError] = useState('')
  const options = [
    ...(current ? [{ agentId: current.agentId, name: current.name, visibility: current.visibility }] : []),
    ...(agentFixed ? [] : (candidates.data?.agents ?? []).filter((agent) => agent.agentId !== current?.agentId)),
  ]
  const submit = async () => {
    if (!agentId) return
    setError('')
    try {
      const general = instructions.trim()
      await save.mutateAsync({ agentId, mode, instructions: general ? { general } : null })
    } catch (cause) { setError(refusal(cause)) }
  }
  if (!agentFixed && candidates.isLoading) return null
  if (!agentFixed && candidates.isError) {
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
  const instructionsId = `${endpointId}-${fieldId}-instructions`
  return (
    <div className="space-y-2 pt-1" data-testid={`choose-${testId}`}>
      {/* Top-aligned: the kept agent's note sits under its own select, beside the mode. */}
      <div className="flex flex-wrap items-start gap-2">
        {/* `.admin-input` is always 100% wide; its box decides its width. */}
        <div className="min-w-0 flex-[1_1_14rem] space-y-1">
          <select
            aria-describedby={agentFixed ? `${endpointId}-${fieldId}-fixed` : undefined}
            aria-label={t('agents.chooseAgent')}
            className="admin-input"
            disabled={agentFixed}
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
          {agentFixed && current ? (
            <p className="text-xs text-[color:var(--tx3)]" id={`${endpointId}-${fieldId}-fixed`}>
              {t('agents.comments.agentFixed', { agent: current.name })}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 flex-[1_1_12rem] sm:flex-none">
          <select
            aria-label={t('agents.mode')}
            className="admin-input"
            onChange={(event) => setMode(event.target.value as ClientsResponseMode)}
            value={mode}
          >
            {MODES.map((option) => <option key={option} value={option}>{t(`${words}.modes.${option}`)}</option>)}
          </select>
        </div>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">{t(`${words}.modeHelp.${mode}`)}</p>
      <div className="space-y-1">
        <label className="block text-xs font-semibold text-[color:var(--tx2)]" htmlFor={instructionsId}>
          {t('agents.instructions')}
        </label>
        <textarea
          aria-describedby={`${instructionsId}-help`}
          className="admin-input min-h-[4.5rem]"
          id={instructionsId}
          maxLength={4000}
          onChange={(event) => setInstructions(event.target.value)}
          value={instructions}
        />
        <p className="text-xs text-[color:var(--tx3)]" id={`${instructionsId}-help`}>
          {t(`${words}.instructionsHelp`)}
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
