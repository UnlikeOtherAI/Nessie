import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { effectiveUserIdOfActor } from './pa-tools/access.js'
import { countActiveOwnedSchedules } from './schedule-tools.js'
import type { RunContext } from './execute/types.js'

/** Active schedules a person may hold with one agent before another waits for their approval. */
export const SCHEDULES_BEFORE_APPROVAL = 25
const SCHEDULE_TOOL_IDS = new Set(['schedule_task', 'schedule_message'])

export const scheduleCountGateReason = (active: number): string =>
  `You already have ${active} active schedules with this agent, so a new one waits for your approval.`

/**
 * The `structuralGate` hook for `schedule_task` and `schedule_message`. Nothing
 * refuses a schedule, but loop detection only catches identical calls and an
 * unattended run continues on its own, so a run could otherwise create distinct
 * schedules without end. Once the person who would own the new schedule holds
 * `SCHEDULES_BEFORE_APPROVAL` active ones with this agent, the call waits for
 * that person's Approve on a card in the conversation it came from
 * (docs/approval-gating-spec.md). A schedule nobody started is the agent
 * owner's to approve; with nobody to ask, it is created. Below the threshold the
 * agent's policy decides, as for any tool. Every other tool returns null.
 */
export const buildScheduleCountApprovalHook = (
  prisma: PrismaClient, context: RunContext, actorContext: AuthorizedActionContext,
) =>
  async (input: { toolName: string; args: Record<string, unknown> }) => {
    if (!SCHEDULE_TOOL_IDS.has(input.toolName)) return null
    const owner = effectiveUserIdOfActor(actorContext)
    const approver = owner ?? context.agent.ownerUserId ?? null
    if (!approver) return { escalate: false }
    const active = await countActiveOwnedSchedules(prisma,
      { actorContext, agentId: context.agent.id, channel: context.channel }, owner)
    if (active < SCHEDULES_BEFORE_APPROVAL) return { escalate: false }
    return {
      escalate: true,
      reason: scheduleCountGateReason(active),
      contextExtra: { activeSchedules: active },
      requiredApproverUserId: approver,
    }
  }
