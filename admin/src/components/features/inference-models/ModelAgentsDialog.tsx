import type { DeploymentModelRecord } from '../../../facades/inference-models/hooks'
import { usePinnedAgents } from '../../../facades/inference-models/pinned-agents'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { AgentVisibilityPill } from '../../shared/AgentVisibilityPill'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'

/** "1 agent", "3 agents". */
export const agentsPhrase = (count: number): string => `${count} ${count === 1 ? 'agent' : 'agents'}`

/**
 * The words on a row's agent count: plain on a model that is available, and
 * on one turned off, the fact the owner needs before and after the switch —
 * that turning it off stopped nothing already on it.
 */
export const modelUsageLabel = (model: Pick<DeploymentModelRecord, 'agentCount' | 'enabled'>): string =>
  model.enabled ? agentsPhrase(model.agentCount) : `Still used by ${agentsPhrase(model.agentCount)}`

/** What the count has that the list does not: other people's private agents. */
export const unlistedNote = (unlisted: number): string | null => {
  if (unlisted <= 0) return null
  return unlisted === 1
    ? '1 more is private to its owner, so it isn’t listed here.'
    : `${unlisted} more are private to their owners, so they aren’t listed here.`
}

/**
 * The agents behind a catalogue row's count, each opening its page. A model
 * turned off keeps every agent already on it running
 * (`docs/standards/inference-model-availability.md`), so this is where an
 * owner sees who still depends on it and goes to move them.
 */
export const ModelAgentsDialog = ({
  model,
  onClose,
  teamId,
}: {
  model: DeploymentModelRecord | null
  onClose: () => void
  teamId: string | null
}) => {
  const { token } = useAuthSession()
  const agents = usePinnedAgents(model ? { model: model.model, provider: model.provider } : null, teamId)
  const listed = agents.data ?? []
  const note = model && agents.isSuccess ? unlistedNote(model.agentCount - listed.length) : null

  return (
    <Dialog
      description={model
        ? model.enabled
          ? `The agents that run on ${model.displayName}.`
          : `${model.displayName} is turned off for new choices. These agents were set up on it before, and still run on it until somebody moves them to another model.`
        : undefined}
      onClose={onClose}
      open={model !== null}
      title={model ? `Agents on ${model.displayName}` : 'Agents'}
    >
      <div className="grid gap-3 p-4">
        <QueryState
          emptyLabel="None of them are agents you can see."
          errorLabel="The agents could not be loaded."
          isEmpty={listed.length === 0}
          loadingLabel="Loading agents…"
          query={agents}
        >
          {() => (
            <RowList label={model ? `Agents on ${model.displayName}` : 'Agents'}>
              {listed.map((agent) => (
                <Row
                  href={`/admin/agents/${encodeURIComponent(agent.id)}`}
                  key={agent.id}
                  leading={<AgentAvatar agent={agent} size="sm" token={token} />}
                  subtitle={agent.role}
                  title={agent.name}
                  trailing={<AgentVisibilityPill visibility={agent.visibility} />}
                />
              ))}
            </RowList>
          )}
        </QueryState>
        {note ? <p className="text-xs text-[color:var(--tx3)]">{note}</p> : null}
      </div>
    </Dialog>
  )
}
