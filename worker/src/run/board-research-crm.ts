import type { Prisma, PrismaClient } from '@prisma/client'
import { deepCrmArgumentsSha256, resolveDeepCrmPerson, type HumanAuthorityAdmission } from '@nessie/runtime'
import { BoardResearchAuthorizationSchema, TICKET_WORK_PURPOSE,
  type AuthorizedActionContext } from '@nessie/schemas'
import { BoardResearchAuthorityError, lockBoardResearchAgent, lockTicketForWork,
  prepareBoardResearchSponsor } from '@nessie/team-admin'
import { enqueueTicketWorkNews, syncTicketWorkClock, ticketWorkStuckKey } from '@nessie/executor-manage'
import { invocationExecutorToken } from './execute/lifecycle.js'
import { deepCrmRequestId, type DeepCrmCallOutcome } from './deepcrm-call.js'

export class BoardResearchEffectUncertainError extends Error {
  readonly fatalToolExecution = true
  constructor(readonly effectId: string) {
    super(`CRM effect ${effectId} needs readback before this company can finish. The action must not be repeated.`)
    this.name = 'BoardResearchEffectUncertainError'
  }
}

/** Process-local lane, derived only from the persisted work's explicit human sponsorship. */
export const prepareBoardResearchCrm = async (
  prisma: PrismaClient, input: { actorContext: AuthorizedActionContext; runId: string },
  admission?: HumanAuthorityAdmission,
) => {
  const actor = input.actorContext
  const workId = actor.actionContext.ticketWorkId
  if (actor.actionContext.purpose !== TICKET_WORK_PURPOSE || !workId
    || actor.actor.actorType !== 'agent' || actor.actionContext.effectiveUserId || actor.actionContext.uoaIdentity) return null
  const work = await prisma.agentTicketWork.findFirst({ where: { id: workId, agentId: actor.actor.actorId,
    organizationId: actor.tenant.organizationId },
  select: { triggerId: true, taskId: true, boardResearchAuthorization: true } })
  if (!work?.boardResearchAuthorization) return null
  if (!work.triggerId) throw new BoardResearchAuthorityError('revoked')
  const captured = BoardResearchAuthorizationSchema.parse(work.boardResearchAuthorization)
  const sponsor = await prepareBoardResearchSponsor(prisma,
    { authorization: captured, triggerId: work.triggerId }, admission)
  await prisma.$transaction(tx => sponsor.consume(tx, { workId, runId: input.runId }))

  return {
    authorization: captured,
    /** Resolve the real sponsor as a separate principal; never modify the machine's actor context. */
    person: (team: { externalOrgId: string; externalTeamId: string }) =>
      resolveDeepCrmPerson(sponsor.actorContext, team),
    permits: (registryEntryId: string | undefined) => Boolean(registryEntryId
      && captured.policy.crmRegistryEntryIds.includes(registryEntryId)),
    execute: async (
      call: { registryEntryId: string; toolCallId: string; tool: string; args: Record<string, unknown> },
      execute: () => Promise<DeepCrmCallOutcome>,
    ): Promise<{ outcome: DeepCrmCallOutcome; effectId: string }> => {
      // Every effect re-prepares the original, so a setup-time success is never a standing receipt.
      const fresh = await prepareBoardResearchSponsor(prisma,
        { authorization: captured, triggerId: work.triggerId! }, admission)
      const executorToken = invocationExecutorToken(input.runId)
      if (!executorToken) throw new BoardResearchAuthorityError('changed')
      const argsHash = deepCrmArgumentsSha256(call.args)
      const kind = captured.policy.crmReadRegistryEntryIds.includes(call.registryEntryId) ? 'read' : 'write'
      const claim = await prisma.$transaction(async tx => {
        await lockBoardResearchAgent(tx, captured.researcherAgentId)
        await lockTicketForWork(tx, work.taskId)
        await tx.$queryRaw`SELECT id FROM runs WHERE id = ${input.runId}::uuid FOR SHARE`
        if (!await tx.run.count({ where: { id: input.runId, executorToken, status: 'running', cancelRequestedAt: null } })) {
          throw new BoardResearchAuthorityError('changed')
        }
        await fresh.consume(tx, { workId, runId: input.runId, registryEntryId: call.registryEntryId })
        const existing = await tx.agentTicketWorkEffect.findUnique({
          where: { runId_toolCallId: { runId: input.runId, toolCallId: call.toolCallId } },
        })
        if (existing && (existing.workId !== workId || existing.authorizationId !== captured.id
          || existing.registryEntryId !== call.registryEntryId || existing.argumentsHash !== argsHash
          || existing.fingerprint !== captured.fingerprints[call.registryEntryId]
          || existing.providerTool !== call.tool || existing.kind !== kind)) throw new BoardResearchAuthorityError('changed')
        const previous = existing ?? (kind === 'write' ? await tx.agentTicketWorkEffect.findFirst({ where: { workId,
          authorizationId: captured.id, registryEntryId: call.registryEntryId, argumentsHash: argsHash, kind: 'write' } }) : null)
        if (previous) {
          if (previous.state === 'observed' && previous.resultHash) return { effect: previous, reused: true }
          throw new BoardResearchEffectUncertainError(previous.id)
        }
        const unknown = await tx.agentTicketWorkEffect.findFirst({ where: {
          organizationId: captured.organizationId, agentId: captured.researcherAgentId,
          state: { in: ['dispatched', 'unknown'] },
          ...(kind === 'read' ? { registryEntryId: call.registryEntryId, argumentsHash: argsHash } : {}),
        }, select: { id: true } })
        if (unknown) throw new BoardResearchEffectUncertainError(unknown.id)
        const effect = await tx.agentTicketWorkEffect.create({ data: { organizationId: captured.organizationId,
          teamId: captured.teamId, agentId: captured.researcherAgentId, workId, runId: input.runId,
          executorToken, toolCallId: call.toolCallId, authorizationId: captured.id,
          authorizationSnapshot: captured as unknown as Prisma.InputJsonValue,
          registryEntryId: call.registryEntryId, fingerprint: captured.fingerprints[call.registryEntryId]!,
          argumentsHash: argsHash, providerRequestId: deepCrmRequestId(actor, call.toolCallId),
          providerTool: call.tool, kind, state: 'dispatched' } })
        return { effect, reused: false }
      })
      const { effect } = claim
      if (claim.reused) return { effectId: effect.id, outcome: { ok: true, answer: { kind: 'complete',
        output: `This exact action already has an observed receipt: ${effect.id}. It was not dispatched again. `
          + 'Read the current CRM record through an approved readback action.', structured: null } } }
      const hold = async () => {
        await prisma.$transaction(async tx => {
          await lockBoardResearchAgent(tx, captured.researcherAgentId)
          const at = new Date()
          const data = { status: 'parked', stateReason: 'research_effect_uncertain' }
          // Already in a parking only a person can clear: the reason changes, the parking and its news stay.
          await tx.agentTicketWork.updateMany({ where: { id: workId, status: 'parked', stuckAt: { not: null } }, data })
          // Parking for an effect nobody can confirm: only a person can clear it, so it is news — from live
          // work, and from work parked quietly before (the trigger switched off).
          const parked = await tx.agentTicketWork.updateMany({ where: { id: workId, OR: [
            { status: { in: ['active', 'queued', 'waiting_machine'] } }, { status: 'parked', stuckAt: null },
          ] }, data: { ...data, stuckAt: at } })
          if (parked.count > 0) {
            await enqueueTicketWorkNews(tx, { organizationId: captured.organizationId, workId, event: 'stuck',
              key: ticketWorkStuckKey(at) })
          }
          if (await tx.agentTicketWork.count({ where: { id: workId } })) await syncTicketWorkClock(tx, workId, at)
        })
      }
      let outcome: DeepCrmCallOutcome
      try { outcome = await execute() } catch (error) {
        await prisma.agentTicketWorkEffect.updateMany({ where: { id: effect.id, state: 'dispatched', executorToken },
          data: { state: 'unknown', settledAt: new Date() } }).catch(() => undefined)
        await hold()
        throw error
      }
      // A normal transport failure is not evidence of non-application. Neither is an approval request.
      const observed = outcome.ok && outcome.answer.kind === 'complete'
      await prisma.agentTicketWorkEffect.updateMany({ where: { id: effect.id, state: 'dispatched', executorToken },
        data: { state: observed ? 'observed' : 'unknown', settledAt: new Date(),
          resultHash: observed && outcome.ok ? deepCrmArgumentsSha256({ result: outcome.answer }) : null } })
      if (!observed) {
        await hold()
        throw new BoardResearchEffectUncertainError(effect.id)
      }
      return { outcome, effectId: effect.id }
    },
  }
}

export type BoardResearchCrm = NonNullable<Awaited<ReturnType<typeof prepareBoardResearchCrm>>>
