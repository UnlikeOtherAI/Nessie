import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAgentAvailability } from '../../../facades/agents/hooks'
import { agentAvailabilityLabel } from './agent-availability-label'
import { PresenceBadge } from '../../primitives/PresenceBadge'

type AgentAvailabilityProps = {
  agentId: string
  canRepair: boolean
  className?: string
  compact?: boolean
  localBindingId?: string | null
  provider?: string | null
  /** A compact dot that is not inside another link still offers Repair, as a conversation header does. */
  repairInCompact?: boolean
  systemManaged?: boolean
}

/**
 * A local agent's availability is not a person's PresenceProvider state.  It
 * is read from the server only for a local-pinned agent, so ordinary agents do
 * not acquire a misleading offline dot or an extra request.
 */
export const AgentAvailability = ({
  agentId,
  canRepair,
  className,
  compact = false,
  localBindingId,
  provider,
  repairInCompact = false,
  systemManaged = false,
}: AgentAvailabilityProps) => {
  const { t } = useTranslation('agents')
  const isLocal = provider === 'local/ollama' || provider === 'executor/chatgpt' || Boolean(localBindingId)
  const availability = useAgentAvailability(agentId, isLocal || systemManaged)
  const [now, setNow] = useState(Date.now)
  const value = availability.data
  const expiresAt = value ? Date.parse(value.validUntil) : NaN
  useEffect(() => {
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return undefined
    const timer = setTimeout(() => setNow(Date.now()), expiresAt - Date.now())
    return () => clearTimeout(timer)
  }, [expiresAt])
  if (!isLocal && !value?.inference) return null

  const state = availability.isError || !Number.isFinite(expiresAt) || expiresAt <= Math.max(now, Date.now())
    ? 'unknown' : value?.availability ?? 'unknown'
  const { label, shown, fixedOnComputer } = agentAvailabilityLabel({ state, value, provider }, t)
  // A built-in's local model is the reader's own private choice (the read is
  // scoped to them), so they repair it even though they cannot edit the agent.
  // Sharing is the computer owner's switch, not something the agent's settings can repair.
  const repair = (!compact || repairInCompact) && state !== 'online' && (canRepair || systemManaged)
    && shown !== 'notShared' && !fixedOnComputer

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
          to={`/admin/agents/${agentId}?tab=settings`}
        >
          {t('availability.repair')}
        </Link>
      ) : null}
    </span>
  )
}
