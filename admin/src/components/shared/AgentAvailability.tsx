import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { isPersonalInferenceBuiltin, type AgentRecord } from '@nessie/schemas'
import { useAgentAvailability } from '../../facades/agents/hooks'
import { PresenceBadge } from '../primitives/PresenceBadge'

export type AgentInferenceIdentity = Pick<AgentRecord,
  'provider' | 'localInferenceBindingId' | 'systemManaged' | 'agentKind' | 'systemSlug'>

export const AgentAvailabilityOverlay = ({ agent, agentId, children, touch }: {
  agent: AgentInferenceIdentity; agentId: string; children: ReactNode; touch?: boolean
}) => (
  <span className="relative inline-flex shrink-0">
    {children}
    <AgentAvailability
      agentId={agentId} builtin={agent} canRepair={false} compact
      className={[
        'absolute -bottom-px -right-px rounded-full',
        touch ? 'ring-[3px] ring-[color:var(--sb)]' : 'ring-2 ring-[color:var(--panel)]',
      ].join(' ')}
      provider={agent.provider} localBindingId={agent.localInferenceBindingId}
    />
  </span>
)

type AgentAvailabilityProps = {
  agentId: string
  canRepair: boolean
  className?: string
  compact?: boolean
  localBindingId?: string | null
  provider?: string | null
  /** A compact dot that is not inside another link still offers Repair, as a conversation header does. */
  repairInCompact?: boolean
  /** Only supply the built-in identity on surfaces that may show a private choice. */
  builtin?: Pick<AgentRecord, 'agentKind' | 'systemManaged' | 'systemSlug'>
}

// Skip the query observer and expiry clock altogether for cloud-only rows.
// Older, partial directory records still need the server to resolve the choice.
export const availabilitySource = (props: AgentAvailabilityProps) => {
  const { builtin, localBindingId, provider } = props
  const isLocal = provider === 'local/ollama' || provider === 'executor/chatgpt' || Boolean(localBindingId)
  const mayHaveChoice = builtin?.systemManaged && (builtin.agentKind === undefined
    || builtin.systemSlug === undefined || isPersonalInferenceBuiltin(builtin))
  return isLocal || mayHaveChoice ? { isLocal } : null
}

export const AgentAvailability = (props: AgentAvailabilityProps) => {
  const source = availabilitySource(props)
  if (!source) return null
  const { isLocal } = source
  return <AvailabilityBadge {...props} isLocal={isLocal} />
}

export const useAvailabilityLabel = ({
  agentId,
  builtin,
  canRepair,
  compact = false,
  isLocal,
  provider,
  repairInCompact = false,
}: AgentAvailabilityProps & { isLocal: boolean }) => {
  const { t } = useTranslation('agents')
  const availability = useAgentAvailability(agentId)
  const [now, setNow] = useState(Date.now)
  const value = availability.data
  const expiresAt = value ? Date.parse(value.validUntil) : NaN
  useEffect(() => {
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return undefined
    const timer = setTimeout(() => setNow(Date.now()), expiresAt - Date.now())
    return () => clearTimeout(timer)
  }, [expiresAt])
  if (!isLocal && !value?.inference) return null
  // No local model is chosen for this agent (a built-in's reader has not picked
  // one, or a stale binding names none): there is nothing to call offline.
  if (value?.reason === 'unconfigured' && !value.inference) return null

  const state = availability.isError || !Number.isFinite(expiresAt) || expiresAt <= Math.max(now, Date.now())
    ? 'unknown' : value?.availability ?? 'unknown'
  const effectiveProvider = value?.inference?.provider ?? provider
  const chatgpt = effectiveProvider === 'executor/chatgpt'
  // A binding whose saved proof no longer holds is not offline: the person chooses the model again.
  // On a computer shared with the team the label says where it runs and when it is full.
  const shown = state === 'offline' && value?.reason === 'needs_reauthorization' ? 'reselect'
    : chatgpt ? state
    : state === 'offline' && value?.reason === 'not_shared' ? 'notShared'
    : state === 'online' && value?.reason === 'busy' ? 'busy'
    : state === 'online' && value?.inference?.sharedWithTeam ? 'shared' : state
  const label = t(chatgpt ? `availability.chatgpt.${shown}` : `availability.${shown}`,
    { computer: value?.inference?.computerLabel })
  // A built-in's local model is the reader's own private choice (the read is
  // scoped to them), so they repair it even though they cannot edit the agent.
  // Sharing is the computer owner's switch, not something the agent's settings can repair.
  const repair = (!compact || repairInCompact) && state !== 'online' && (canRepair || builtin?.systemManaged) && shown !== 'notShared'

  return { state, label, repair }
}

const AvailabilityBadge = (props: AgentAvailabilityProps & { isLocal: boolean }) => {
  const { t } = useTranslation('agents')
  const { agentId, className, compact } = props
  const result = useAvailabilityLabel(props)
  if (!result) return null
  const { state, label, repair } = result
  return (
    <span className={[
      'inline-flex shrink-0 items-center gap-1.5 text-xs text-[color:var(--tx3)]', className,
    ].filter(Boolean).join(' ')}
      data-local-model-state={state} title={label}>
      {state === 'offline' ? (
        <span aria-hidden className="block h-2 w-2 rounded-full bg-[color:var(--danger)]" />
      ) : <PresenceBadge ringWidth={0} size={8} state={state} />}
      <span aria-live="polite" className={compact ? 'sr-only' : undefined}>{label}</span>
      {repair ? (
        <Link
          className="text-[color:var(--lnk)] hover:underline"
          to={`/admin/agents/${agentId}`}
        >
          {t('availability.repair')}
        </Link>
      ) : null}
    </span>
  )
}
