import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsAgentMode, CommsEndpoint, CommsEndpointAgent } from '@nessie/schemas'
import {
  commsAgentModeKeys, commsAgentModeOptions, isCommsAgentResponder, presentedCommsAgentMode,
} from '../../components/features/comms/agent-mode-policy'
import { AgentVisibilityPill, agentSelectionLabel } from '../../components/shared/AgentVisibilityPill'
import { QueryState } from '../../components/shared/QueryState'
import {
  useCommsEndpointAgentCandidates,
  useCommsEndpointAgents,
  useRemoveCommsEndpointAgent,
  useSetCommsEndpointAgent,
} from '../../facades/comms/agents'
import { HireRecruitDoorway } from '../../components/features/recruits/RecruitSetupList'
import { RECRUIT_HIRED_PARAM, recruitParamId } from '../../components/features/recruits/recruit-setup-view'
import { ChannelAgentInstructions } from './ChannelAgentInstructions'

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

const RoleSelect = ({ disabled, label, onChange, provider, value }: {
  disabled?: boolean
  label: string
  onChange: (mode: CommsAgentMode) => void
  provider: CommsEndpoint['provider']
  value: CommsAgentMode
}) => {
  const { t } = useTranslation('comms')
  return (
    <select
      aria-label={label}
      className="admin-input"
      disabled={disabled}
      onChange={(event) => onChange(event.target.value as CommsAgentMode)}
      value={presentedCommsAgentMode(provider, value)}
    >
      {commsAgentModeOptions(provider).map((mode) => <option key={mode} value={mode}>
        {t(commsAgentModeKeys(provider, mode).label)}
      </option>)}
    </select>
  )
}

const AgentRow = ({ agent, endpointId, provider }: {
  agent: CommsEndpointAgent; endpointId: string; provider: CommsEndpoint['provider']
}) => {
  const { t } = useTranslation('comms')
  const setAgent = useSetCommsEndpointAgent(endpointId)
  const remove = useRemoveCommsEndpointAgent(endpointId)
  const refusal = useAgentRefusal()
  const [error, setError] = useState('')
  const busy = setAgent.isPending || remove.isPending
  const run = async (action: () => Promise<unknown>) => {
    setError('')
    try { await action() } catch (cause) { setError(refusal(cause)) }
  }
  const mode = presentedCommsAgentMode(provider, agent.mode)
  // The role as saved now: words still waiting to save when the role changes never put the old role back.
  const savedMode = useRef(mode)
  savedMode.current = mode
  const choose = (choice: CommsAgentMode) => void run(() => setAgent.mutateAsync({
    agentId: agent.agentId, mode: presentedCommsAgentMode(provider, choice),
  }))
  return (
    <li className="space-y-1 py-3" data-agent-id={agent.agentId}>
      <div className="flex flex-wrap items-center gap-2">
        <AgentVisibilityPill visibility={agent.visibility} />
        <Link
          className="min-w-0 flex-1 truncate text-sm font-semibold text-[color:var(--tx)] hover:underline"
          to={`/admin/agents/${encodeURIComponent(agent.agentId)}`}
        >
          {agent.name}
        </Link>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="min-w-0 flex-1 sm:flex-none">
            <RoleSelect
              disabled={busy}
              label={t('agents.roleFor', { agent: agent.name })}
              onChange={choose}
              provider={provider}
              value={mode}
            />
          </div>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={busy}
            onClick={() => void run(() => remove.mutateAsync(agent.agentId))}
            type="button"
          >
            {t('accounts.remove')}
          </button>
        </div>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">
        {t(commsAgentModeKeys(provider, mode).help)}
      </p>
      {/* Only an agent a customer's message wakes reads the channel's instructions. */}
      {isCommsAgentResponder(mode) ? (
        <ChannelAgentInstructions
          initial={agent.instructions}
          onSave={(instructions) => setAgent.mutateAsync({
            agentId: agent.agentId, mode: savedMode.current, instructions,
          })}
        />
      ) : null}
      {provider === 'email' && isCommsAgentResponder(mode) ? (
        <div className="space-y-1 pt-2">
          <label className="block text-xs text-[color:var(--tx3)]">
            {t('agents.questionChannelFor', { agent: agent.name })}
            <select aria-label={t('agents.questionChannelFor', { agent: agent.name })}
              className="admin-input mt-1" disabled={busy}
              value={agent.questionChannelId ?? ''}
              onChange={event => void run(() => setAgent.mutateAsync({ agentId: agent.agentId, mode,
                questionChannelId: event.target.value || null }))}>
              <option value="">{t('agents.questionOff')}</option>
              {agent.questionChannelId
                && !agent.questionChannels.some(channel => channel.id === agent.questionChannelId)
                ? <option value={agent.questionChannelId} disabled>{t('agents.questionUnavailable')}</option> : null}
              {agent.questionChannels.map(channel => <option key={channel.id} value={channel.id}>
                {channel.project} · {channel.label}
              </option>)}
            </select>
          </label>
          <p className="text-xs text-[color:var(--tx3)]">{t('agents.questionHelp')}</p>
          {agent.questionToolPolicy === 'disabled' ? (
            <p className="text-xs text-[color:var(--warning-text)]">
              {t('agents.questionToolDisabled')}{' '}
              <Link className="text-[color:var(--lnk)] hover:underline"
                to={`/admin/agents/${encodeURIComponent(agent.agentId)}?tab=access`}>{t('agents.questionTools')}</Link>
            </p>
          ) : null}
          {agent.questionChannelId ? <Link className="text-xs text-[color:var(--lnk)] hover:underline"
            to={`/channels/${encodeURIComponent(agent.questionChannelId)}`}>{t('agents.questionOpen')}</Link> : null}
        </div>
      ) : null}
      {agent.authorized ? null : (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--warning-text)]">
          <span>{t('agents.unauthorized')}</span>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={busy}
            onClick={() => choose(mode)}
            type="button"
          >
            {t('agents.reauthorize')}
          </button>
        </div>
      )}
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </li>
  )
}

/**
 * The agent a hire from this channel's doorway just made, once the server
 * offers it as a candidate here — which is what proves it is this team's.
 */
const useJustHired = (options: readonly { agentId: string }[]): string | null => {
  const [params] = useSearchParams()
  const hired = recruitParamId(params.get(RECRUIT_HIRED_PARAM))
  return hired && options.some((option) => option.agentId === hired) ? hired : null
}

const AddAgent = ({ endpointId, hasResponder, provider }: {
  endpointId: string; hasResponder: boolean; provider: CommsEndpoint['provider']
}) => {
  const { t } = useTranslation('comms')
  const { t: tr } = useTranslation('recruits')
  const candidates = useCommsEndpointAgentCandidates(endpointId, true)
  const setAgent = useSetCommsEndpointAgent(endpointId)
  const refusal = useAgentRefusal()
  const [agentId, setAgentId] = useState('')
  const [mode, setMode] = useState<CommsAgentMode>('on_request')
  const [error, setError] = useState('')
  const options = candidates.data?.agents ?? []
  const justHired = useJustHired(options)
  // Offer the new agent in the picker; the person still chooses its role and presses Add.
  useEffect(() => { if (justHired) setAgentId(justHired) }, [justHired])
  // Nobody drafts or replies here yet: Nessie's recruit is one way to change that.
  const doorway = hasResponder ? null : <HireRecruitDoorway endpointId={endpointId} />
  const add = async () => {
    if (!agentId) return
    setError('')
    try {
      await setAgent.mutateAsync({ agentId, mode: presentedCommsAgentMode(provider, mode) })
      setAgentId('')
      setMode('on_request')
    } catch (cause) { setError(refusal(cause)) }
  }
  if (candidates.isLoading) return null
  if (candidates.isError) {
    return <p className="text-xs text-[color:var(--danger-text)]" role="alert">{t('agents.candidatesError')}</p>
  }
  if (options.length === 0) {
    // The doorway is its own line, as under the picker: inline, two links read as one.
    return (
      <div className="space-y-1">
        <p className="text-sm text-[color:var(--tx3)]">
          {t('agents.noCandidates')}{' '}
          <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/agents/new">{t('agents.createAgent')}</Link>
        </p>
        {doorway ? <p className="text-sm">{doorway}</p> : null}
      </div>
    )
  }
  return (
    <div className="space-y-1 pt-1">
      {justHired && agentId === justHired ? (
        <p className="text-sm text-[color:var(--tx2)]" data-testid="recruit-hired-on-channel" role="status">
          {tr('doorway.hiredOnChannel')}
        </p>
      ) : null}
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
        <div className="min-w-0 flex-[1_1_10rem] sm:flex-none">
          <RoleSelect label={t('agents.newRole')} onChange={setMode} provider={provider} value={mode} />
        </div>
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={!agentId || setAgent.isPending}
          onClick={() => void add()}
          type="button"
        >
          {t('agents.add')}
        </button>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">
        {t(commsAgentModeKeys(provider, mode).help)}
      </p>
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      {doorway ? <p className="text-sm">{doorway}</p> : null}
    </div>
  )
}

/**
 * The agents that answer this channel as the business, and how far each may
 * go alone. A role takes effect as it is chosen, like a person's role above.
 */
export const ChannelAgentsSection = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  const agents = useCommsEndpointAgents(endpoint.id, endpoint.canManageAgents)
  const roomChannelId = agents.data?.roomChannelId ?? endpoint.roomChannelId
  return (
    <section aria-labelledby="comms-channel-agents" className="space-y-2 border-t border-[color:var(--sep)] py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-[color:var(--tx)]" id="comms-channel-agents">
          {t(endpoint.canManageAgents ? 'agents.title' : 'agentLine.activity')}
        </h3>
        {roomChannelId ? (
          <Link
            className="text-sm text-[color:var(--lnk)] hover:underline"
            to={`/comms/accounts/${encodeURIComponent(endpoint.id)}/activity`}
          >
            {t('agents.openActivity')}
          </Link>
        ) : null}
      </div>
      {endpoint.canManageAgents ? <>
        <p className="text-sm text-[color:var(--tx3)]">
          {endpoint.provider === 'email'
            ? t('agents.emailIntro', { label: endpoint.label }) : t('agents.intro', { label: endpoint.label })}
        </p>
        <QueryState errorLabel={t('agents.error')} loadingLabel={t('agents.loading')} query={agents}>
          {() => (
            <>
              {(agents.data?.agents ?? []).length === 0 ? (
                <p className="text-sm text-[color:var(--tx3)]">{t('agents.empty')}</p>
              ) : (
                <ul className="divide-y divide-[color:var(--sep)]" aria-label={t('agents.title')}>
                  {(agents.data?.agents ?? []).map((agent) => (
                    <AgentRow agent={agent} endpointId={endpoint.id} key={agent.agentId} provider={endpoint.provider} />
                  ))}
                </ul>
              )}
              <AddAgent endpointId={endpoint.id} provider={endpoint.provider}
                hasResponder={(agents.data?.agents ?? []).some((agent) => isCommsAgentResponder(agent.mode))} />
            </>
          )}
        </QueryState>
      </> : null}
    </section>
  )
}
