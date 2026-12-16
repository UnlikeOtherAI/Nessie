import { privateTicketOwnerGrantForActor } from '@nessie/runtime'
import type { AgentTaskActor } from '@nessie/team-admin'
import { BOARD_ISSUE_ARRIVED_PURPOSE, SUPPORT_TRIAGE, type AuthorizedActionContext } from '@nessie/schemas'

import { isTicketWorkRun } from '../execute/ticket-work-setup.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveActingMember, resolveRunTeamId, type ActingMember } from './access.js'

/**
 * Who a ticket tool acts as (docs/standards/ticket-work.md → "A `ticket.work`
 * run acts as the agent").
 *
 * On every run a person is behind, the acting member: the person, their live
 * role, their project access (`resolveActingMember`). On a `ticket.work` run
 * there is no person to act as, and the run must never reconstruct one — not
 * the mover, not the trigger's author — so the member is the agent itself. Its
 * reach is its live binding to the run's project channel (`projectFor`), and
 * the shared ticket functions take it as an `AgentTaskActor`, which writes
 * `agent:<id>` with the run. It is never routed through `requireActingUserId`.
 *
 * Only the tools that can act this way resolve a `TicketMember`
 * (`TICKET_WORK_PROJECT_TOOL_IDS`); every other ticket tool still resolves
 * the acting member, and so refuses a run with no person behind it.
 */
export type AgentTicketMember = {
  userId: null
  agentId: string
  organizationId: string
  /** The run's team: the agent's bindings reach only that team's projects. */
  teamId: string

  isOrganizationAdmin: false
  actorContext: AuthorizedActionContext
}

export type TicketMember = ActingMember | AgentTicketMember

export const resolveTicketMember = async (context: BuiltinToolRuntimeContext): Promise<TicketMember> =>
  (isTicketWorkRun(context.actorContext)
    || context.actorContext.actionContext.purpose === BOARD_ISSUE_ARRIVED_PURPOSE
    || context.actorContext.actionContext.purpose === SUPPORT_TRIAGE)
    ? {
        userId: null,
        agentId: context.agentId,
        organizationId: context.channel.organizationId,
        teamId: resolveRunTeamId(context),

        isOrganizationAdmin: false,
        actorContext: context.actorContext,
      }
    : resolveActingMember(context)

/** The shared ticket functions' actor for an agent with no person behind it. */
export const agentTaskActorFor = (
  context: BuiltinToolRuntimeContext,
  member: AgentTicketMember,
): AgentTaskActor => ({
  organizationId: member.organizationId,
  teamId: member.teamId,
  userId: null,
  isOrganizationAdmin: false,
  agentId: member.agentId,
  unattended: true,
  ownerGrant: privateTicketOwnerGrantForActor(context.actorContext),
  origin: { kind: 'agent', agentId: member.agentId, runId: context.run.id },
})
