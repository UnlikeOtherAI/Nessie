import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LOCAL_CLI_ENGINES, localCliEngineOfModelName } from '@nessie/schemas'
import { useAgentAvailability } from '../../../facades/agents/hooks'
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
  const effectiveProvider = value?.inference?.provider ?? provider
  const chatgpt = effectiveProvider === 'executor/chatgpt'
  // A binding whose saved proof no longer holds is not offline: the person chooses the model again.
  // On a computer shared with the team the label says where it runs and when it is full.
  const shown = state === 'offline' && value?.reason === 'needs_reauthorization' ? 'reselect'
    : chatgpt ? state
    : state === 'offline' && value?.reason === 'not_shared' ? 'notShared'
    : state === 'online' && value?.reason === 'busy' ? 'busy'
    : state === 'online' && value?.inference?.sharedWithTeam ? 'shared' : state
  // Claude Code or Codex on a computer says which, and what stops it there.
  const cliEngine = localCliEngineOfModelName(value?.inference?.modelName)
  const cliShown = cliEngine && shown !== 'reselect' && shown !== 'notShared'
    ? state === 'online' ? shown === 'busy' ? 'busy' : 'online'
      : state === 'offline' && value?.reason && ['turned_off', 'signed_out', 'paused'].includes(value.reason)
        ? value.reason : state
    : null
  const label = cliEngine && cliShown
    ? t(`availability.cli.${cliShown}`, { computer: value?.inference?.computerLabel,
      engine: LOCAL_CLI_ENGINES[cliEngine].label, program: LOCAL_CLI_ENGINES[cliEngine].program })
    : t(chatgpt ? `availability.chatgpt.${shown}` : `availability.${shown}`,
      { computer: value?.inference?.computerLabel })
  // A built-in's local model is the reader's own private choice (the read is
  // scoped to them), so they repair it even though they cannot edit the agent.
  // Sharing is the computer owner's switch, not something the agent's settings can repair,
  // and neither is a CLI that is paused, turned off or signed out on its computer.
  const fixedOnComputer = cliShown === 'turned_off' || cliShown === 'signed_out' || cliShown === 'paused'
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
