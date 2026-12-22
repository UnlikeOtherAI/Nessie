import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n/i18n'
import type { AgentRecord } from '../../../lib/api-client'
import { useUpdateAgent } from '../../../facades/agents/hooks'
import { memberDisplayName } from '../../../lib/member-display-name'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { AgentVisibilityPill } from '../../shared/AgentVisibilityPill'
import {
  agentOwnershipState,
  canChangeAgentOwner,
  useAgentEditViewer,
  type AgentEditViewer,
} from './agent-edit-authority'

/**
 * The agent's ownership state, said in words, with the one control that changes
 * it.
 *
 * Ownership is not decoration here: it now decides who may rewrite the agent.
 * "Team-owned" means every member entitled to the agent may edit it;
 * "Owned by <person>" means that person and organization owners may. A person
 * looking at an agent they cannot edit should be able to read why, and to see
 * whom to ask — so the state is on the header rather than buried in a table
 * cell (Rule zero: every element names the decision it drives).
 *
 * The control appears only for someone entitled to use it: transferring
 * ownership to the team is the owner's or an organization owner's act, and claiming a team-owned
 * agent is organization-owner-only, because an edit helps everyone while a
 * claim locks everyone else out.
 */

type AgentOwnershipStateProps = {
  agent: AgentRecord
}

export const agentOwnershipLabel = (agent: AgentRecord, viewer: AgentEditViewer): string => {
  const state = agentOwnershipState(agent)
  const ownerName = memberDisplayName(agent.owner?.displayName)
    ?? i18n.t('ownership.anotherMember', { ns: 'agents' })
  const isViewerOwner = Boolean(viewer.userId) && agent.ownerUserId === viewer.userId

  return state === 'private' || state === 'person_owned'
    ? isViewerOwner
      ? i18n.t('ownership.ownedByYou', { ns: 'agents' })
      : i18n.t('ownership.ownedByNamed', { ns: 'agents', name: ownerName })
    : i18n.t('ownership.teamOwned', { ns: 'agents' })
}

export function useAgentOwnership(agent: AgentRecord) {
  const { t } = useTranslation('agents')
  const viewer = useAgentEditViewer()
  const updateAgent = useUpdateAgent()
  const [pendingAction, setPendingAction] = useState<'transfer' | 'claim' | null>(null)

  const state = agentOwnershipState(agent)

  const label = agentOwnershipLabel(agent, viewer)

  const mayChangeOwner = canChangeAgentOwner(agent, viewer)
  // Transferring ownership hands editing to everyone entitled; claiming takes it away from
  // them. Both are the same PUT field, and both deserve a confirmation.
  const action =
    !mayChangeOwner
      ? null
      : state === 'person_owned'
        ? ('transfer' as const)
        : state === 'team_owned' && viewer.isOrgAdmin
          ? ('claim' as const)
          : null

  const confirm = () => {
    if (!pendingAction || pendingAction !== action) return
    updateAgent.mutate(
      {
        agentId: agent.id,
        ownerUserId: pendingAction === 'transfer' ? null : viewer.userId,
      },
      { onSettled: () => setPendingAction(null) },
    )
  }

  return { t, updateAgent, pendingAction, setPendingAction, state, label, action, confirm }
}

export const AgentOwnershipState = ({ agent }: AgentOwnershipStateProps) => {
  const { t, updateAgent, pendingAction, setPendingAction, state, label, action, confirm } = useAgentOwnership(agent)
  if (state === 'system') return null
  return (
    <span className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[color:var(--tx3)]">
      <AgentVisibilityPill visibility={agent.visibility} />
      <span data-testid="agent-ownership-state">{label}</span>
      {action ? (
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          data-testid="agent-ownership-action"
          disabled={updateAgent.isPending}
          onClick={() => setPendingAction(action)}
          type="button"
        >
          {action === 'transfer' ? t('ownership.transferTeam') : t('ownership.takeOwnership')}
        </button>
      ) : null}
      <ConfirmDialog
        body={
          pendingAction === 'transfer'
            ? t('ownership.transferBody')
            : t('ownership.claimBody')
        }
        confirmLabel={pendingAction === 'transfer' ? t('ownership.transferTeam') : t('ownership.takeOwnership')}
        onCancel={() => setPendingAction(null)}
        onConfirm={confirm}
        open={pendingAction !== null}
        pending={updateAgent.isPending}
        title={
          pendingAction === 'transfer'
            ? t('ownership.transferTitle', { name: agent.name })
            : t('ownership.claimTitle', { name: agent.name })
        }
      />
    </span>
  )
}
