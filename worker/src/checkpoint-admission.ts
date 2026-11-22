import { actorHumanAssuranceResolver, consumeActorHumanAuthority, createUoaHumanAdmission,
  matchesCapturedHumanAuthority, prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, parseUserId, type AuthorizedActionContext } from '@nessie/schemas'
import { resumeSuspendedRun } from '@nessie/team-admin'
import type { Prisma, PrismaClient } from '@prisma/client'
import { InvestigationUnavailableError } from './run/execute/investigation-note.js'
import { resolveInvestigationCitations } from './run/execute/investigation-receipts.js'
import { readNarrativeSources } from './run/execute/narrative-investigation.js'

/** Only a checkpoint with selected evidence needs a live reader. Prepare before taking product locks.
 * The claim verifies both the locked receipt list and the actor that will go on the queue. */
export const prepareNarrativeReader = async (prisma: PrismaClient, run: Prisma.RunWhereInput, input: {
  actor?: AuthorizedActionContext
  admission?: HumanAuthorityAdmission
}): Promise<AuthorizedActionContext | undefined> => {
  const candidate = await prisma.runCheckpoint.findFirst({
    where: { run, consumedByRunId: null, sources: { path: ['investigationReceipts'], not: [] } },
    select: { run: { select: { principalUserId: true, authorizationOrigin: true } } },
  })
  if (!candidate) return
  const saved = AuthorizedActionContextSchema.safeParse(candidate.run.authorizationOrigin)
  const original = saved.success ? saved.data : input.actor
  if (!original) return
  const principal = candidate.run.principalUserId
  const reader = principal ? { ...original, actionContext: {
    ...original.actionContext, effectiveUserId: parseUserId(principal),
  } } : original
  const admission = input.admission ?? createUoaHumanAdmission(prisma, {
    assuranceResolver: input.actor && actorHumanAssuranceResolver(input.actor),
  })
  return (await prepareActorHumanAuthority(admission, reader)).actorContext
}

export const resumeRunWithNarrativeAdmission = (
  tx: Prisma.TransactionClient, input: Parameters<typeof resumeSuspendedRun>[1], reader?: AuthorizedActionContext,
): ReturnType<typeof resumeSuspendedRun> => resumeSuspendedRun(tx, {
  ...input,
  async admitNarrative(sources, actor) {
    try {
      const { investigationReceipts } = readNarrativeSources(sources)
      if (!investigationReceipts.length) return true
      const { channelId, threadId } = actor.actionContext
      if (!reader || !channelId || !threadId || !matchesCapturedHumanAuthority(reader, actor)
        || actor.tenant.organizationId !== input.organizationId
        || (await consumeActorHumanAuthority(tx, reader)).status !== 'allowed') return false
      // These verifier paths use read delegates. The worker repeats this check when the queued job runs.
      await resolveInvestigationCitations({ prisma: tx as PrismaClient }, { actorContext: reader }, {
        channel: { id: channelId, organizationId: input.organizationId }, run: { threadId },
      }, investigationReceipts)
      return true
    } catch (error) {
      if (error instanceof InvestigationUnavailableError) return false
      throw error
    }
  },
})
