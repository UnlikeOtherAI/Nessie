import type { Prisma, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import {
  agentHoursState,
  applicableGuidance,
  RunMemberInstructionsSnapshotSchema,
  UiLanguageSchema,
  UserPreferencesSchema,
  type AgentHoursReopening,
  type RunExecuteJobPayload,
  type RunMemberInstructionsSnapshot,
  type UiLanguage,
} from '@nessie/schemas'
import {
  buildMemberInstructionsLayer,
  isAgentAllowedForMember,
  personalAssistantInstructionsFor,
  readMemberRunRules,
} from '@nessie/team-admin'

import { effectiveUserIdOfActor } from '../pa-tools/access.js'
import type { RunContext } from './types.js'

/*
 * A member's agent rules at run admission (docs/standards/member-agent-rules.md).
 * The person a run works for is its effective person — the same person
 * supervision confines the run for — in the run's own team. At the run's first
 * admission, and only then:
 *
 * - an agent a supervised member may not use does not answer them: the run is
 *   cancelled quietly;
 * - outside the member's agent hours the run is not started: the agent posts
 *   one fixed line saying when it is back, and nothing is charged;
 * - otherwise what the run is told about the person — supervised, age band,
 *   the guidance that applies to this agent — is pinned on the run, and every
 *   later job of the same run reads that snapshot.
 *
 * A continuation or a delegated child is part of work already admitted, so it
 * is pinned but never stopped here. Everything decided is structural: the
 * clock, the agent's id and kind, and the stored rules. No guidance is read
 * for its meaning.
 */

export type MemberRulesDecision =
  | { kind: 'proceed' }
  | { kind: 'agent_not_allowed' }
  | { kind: 'outside_hours'; memberUserId: string; language: UiLanguage; reopens: AgentHoursReopening }

type AdmissionRun = { continuationOfRunId: string | null; delegationRootRunId: string | null }

const memberLanguage = async (prisma: PrismaClient, userId: string): Promise<UiLanguage> => {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { preferences: true } })
  return UiLanguageSchema.safeParse(UserPreferencesSchema.safeParse(user?.preferences).data?.language).data ?? 'en-GB'
}

/** Applies a pinned snapshot to the run's context: the layer above its instructions, and a child's assistant text. */
export const applyMemberInstructions = (context: RunContext, snapshot: RunMemberInstructionsSnapshot): void => {
  context.memberInstructions = buildMemberInstructionsLayer(snapshot)
  // A family's assistant whose owner is supervised takes the child addendum.
  if (snapshot.supervised && context.interfaceInstructions && context.agent.agentKind === 'personal_assistant') {
    context.interfaceInstructions = personalAssistantInstructionsFor('family', { supervised: true })
  }
}

export const admitMemberRules = async (
  prisma: PrismaClient,
  context: RunContext,
  payload: RunExecuteJobPayload,
  run: AdmissionRun,
  now: Date = new Date(),
): Promise<MemberRulesDecision> => {
  const pinned = await prisma.run.findUnique({
    where: { id: context.run.id }, select: { memberInstructionsSnapshot: true },
  })
  const existing = RunMemberInstructionsSnapshotSchema.safeParse(pinned?.memberInstructionsSnapshot)
  if (existing.success) {
    applyMemberInstructions(context, existing.data)
    return { kind: 'proceed' }
  }

  const userId = effectiveUserIdOfActor(payload.actorContext)
  const teamId = context.channel.owningTeamId ?? selectedTeamIdOf(payload.actorContext.tenant)
  const rules = userId
    ? await readMemberRunRules(prisma, { organizationId: context.channel.organizationId, teamId, userId })
    : null
  const firstStart = !run.continuationOfRunId && !run.delegationRootRunId
  if (userId && rules && firstStart) {
    const allowed = rules.supervision && rules.rules.allowedAgentIds.length > 0
      ? rules.rules.allowedAgentIds : null
    if (!isAgentAllowedForMember(allowed, context.agent)) return { kind: 'agent_not_allowed' }
    if (rules.rules.hours) {
      const state = agentHoursState(rules.rules.hours, now)
      if (!state.open) {
        return { kind: 'outside_hours', memberUserId: userId, language: await memberLanguage(prisma, userId),
          reopens: state.reopens }
      }
    }
  }

  const snapshot: RunMemberInstructionsSnapshot = {
    version: 1,
    supervised: rules?.supervision !== null && rules?.supervision !== undefined,
    ageBand: rules?.supervision?.ageBand ?? null,
    guidance: rules ? applicableGuidance({
      agentId: context.agent.id, memberLines: rules.rules.guidance,
      supervisedLines: rules.supervisedLines, supervised: rules.supervision !== null,
    }) : [],
  }
  await prisma.run.update({
    where: { id: context.run.id },
    data: { memberInstructionsSnapshot: snapshot as unknown as Prisma.InputJsonValue },
  })
  applyMemberInstructions(context, snapshot)
  return { kind: 'proceed' }
}
