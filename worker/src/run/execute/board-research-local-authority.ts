import type { Prisma, PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { TICKET_WORK_PURPOSE, type BoardResearchInputAuthority } from '@nessie/schemas'
import { prepareBoardResearchLocalSource, lockBoardResearchLocalSource, consumeBoardResearchLocalSource,
  assertBoardResearchLocalSourceOutput, boardResearchLocalSourceReferences, type PreparedBoardResearchLocalAuthority,
  type BoardResearchLocalScope } from '@nessie/team-admin'
import { currentExecutorToken, invocationExecutorToken } from './lifecycle.js'
import type { RunContext } from './types.js'

export type BoardResearchLocalAuthority = PreparedBoardResearchLocalAuthority
const scope = (context: RunContext,
  executorToken = invocationExecutorToken(context.run.id)): BoardResearchLocalScope => ({
  runId: context.run.id, agentId: context.agent.id,
  threadId: context.run.threadId, channelId: context.channel.id, organizationId: context.channel.organizationId,
  teamId: context.channel.owningTeamId ?? '', projectId: context.channel.projectId ?? '',
  bindingId: context.agent.localInferenceBindingId ?? '', executorToken,
  expectedActor: context.originalHumanActor })

export const prepareBoardResearchLocalAuthority = (
  prisma: PrismaClient, context: RunContext, admission?: HumanAuthorityAdmission,
): Promise<BoardResearchLocalAuthority | null> => context.originalHumanActor?.actionContext.purpose
  === TICKET_WORK_PURPOSE
  // Funding admission precedes the claim. Dispatch prepares again with the live
  // token; every delivery/consumption below still requires that claimed fence.
  ? prepareBoardResearchLocalSource(prisma,
    scope(context, currentExecutorToken(context.run.id)), admission) : Promise.resolve(null)
export const lockBoardResearchLocalAuthority = (
  tx: Prisma.TransactionClient, capability: BoardResearchLocalAuthority, context: RunContext,
) => lockBoardResearchLocalSource(tx, capability, scope(context))
export const consumeBoardResearchLocalAuthority = async (
  db: PrismaClient | Prisma.TransactionClient, capability: BoardResearchLocalAuthority, context: RunContext,
) => (await consumeBoardResearchLocalSource(db, capability, scope(context))).entitlements
export const assertBoardResearchLocalOutput = (
  prisma: PrismaClient, capability: BoardResearchLocalAuthority, context: RunContext,
  proof: BoardResearchInputAuthority | null, admission?: HumanAuthorityAdmission,
) => assertBoardResearchLocalSourceOutput(prisma, capability, scope(context), proof, admission)

export const boardResearchLocalReferences = (capability: BoardResearchLocalAuthority, context: RunContext) =>
  boardResearchLocalSourceReferences(capability, scope(context, currentExecutorToken(context.run.id)))
