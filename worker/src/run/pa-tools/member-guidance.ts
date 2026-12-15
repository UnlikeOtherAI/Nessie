import { MEMBER_GUIDANCE_ADD_TOOL_ID, MemberGuidanceAddInputSchema } from '@nessie/runtime'
import {
  addGuidanceLine,
  MemberRulesChangeRefusedError,
  resolveSupervisionStanding,
  type SupervisionStandingDeps,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'

/**
 * `member_guidance_add` (docs/standards/member-agent-rules.md → "From the
 * Personal Assistant"): the Add button of Admin › People › a member › Guidance,
 * said to the asking admin's own assistant. It asks exactly what
 * `POST /api/v1/identity/people/:userId/guidance` asks — the requester is one of the run's
 * team's admins by their live role, the member an ordinary member of that team
 * from live authority, never the requester and never another admin — and then
 * calls the same `addGuidanceLine`, which writes and audits the line. The
 * text is the model's copy of what the person asked for; nothing here reads it.
 */

const REFUSALS = {
  reader_not_admin: "Only the team's admins add guidance for a member. Ask one of them to add it.",
  administrator: "An owner's or admin's agents follow only their own instructions, so guidance cannot be added for them.",
  self: "Another of the team's admins sets your own agent rules.",
  not_signed_in: 'They can be given guidance once they have signed in.',
  not_in_team: 'That person is not a member of this team. Find them with people_search.',
} as const

const CHANGE_REFUSALS = {
  agent_not_found: 'That agent is not one of this team\'s. Find its id with agent_list, or leave agentId out for every agent.',
  line_not_found: 'That guidance line no longer exists.',
  too_many_lines: 'This member already has as many guidance lines as they can. An admin can remove one in People.',
} as const

export const runMemberGuidanceAddTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  standingDeps: SupervisionStandingDeps = {},
): Promise<ToolExecutionResult> => {
  const input = MemberGuidanceAddInputSchema.parse(args)
  const member = await resolveLiveActingMember(context)
  const standing = await resolveSupervisionStanding(context.prisma, member.actorContext, input.userId, {
    ...standingDeps,
    rosterDeps: { assuranceResolver: context.uoaAssuranceResolver, ...standingDeps.rosterDeps },
  })
  if (standing.kind === 'reader_not_admin') throw new Error(REFUSALS.reader_not_admin)
  if (standing.kind === 'refused') throw new Error(REFUSALS[standing.refusal])
  try {
    const line = await addGuidanceLine(context.prisma, {
      kind: 'member',
      target: { organizationId: standing.organizationId, teamId: standing.teamId, userId: standing.userId },
    }, {
      userId: member.userId,
      requestId: member.actorContext.actionContext.requestId,
    }, { text: input.text, agentId: input.agentId ?? null })
    return {
      inputSummary: `userId=${input.userId}${line.agentId ? ` agentId=${line.agentId}` : ''}`,
      outputPreview: `Added guidance ${line.id} for ${line.agentId ? `agent ${line.agentId}` : 'every agent'} `
        + `working for user ${standing.userId}: ${JSON.stringify(line.text)}. Agents follow it from their next `
        + 'conversation. The member sees only that guidance exists, never its text. Read it back to the person; '
        + 'they can change or remove it in People.',
      toolName: MEMBER_GUIDANCE_ADD_TOOL_ID,
    }
  } catch (error) {
    if (error instanceof MemberRulesChangeRefusedError) throw new Error(CHANGE_REFUSALS[error.reason])
    throw error
  }
}
