import type { PrismaClient } from '@prisma/client'
import { lockLocalInferenceRun, notifyLocalInferenceAttempt } from '@nessie/runtime'
import { ObservedLocalModelSchema, PersonalInferenceAuthoritySchema, PersonalInferenceRunSnapshotSchema,
  sameExecutorInferenceSource } from '@nessie/schemas'
import { acquireAgentToolPolicyLock, lockRootInferenceReservationInTransaction,
  readPersonalAutomationGrant, reconcilePersonalInferenceAttemptInterruption, resolveRunOccurrenceDelivery,
} from '@nessie/team-admin'

/** The retained grant is the recovery signal when a post-commit wake is lost. */
export const reconcilePersonalAutomationAttempts = async (prisma: PrismaClient, scope:
  { automationId: string } | { hostIds: string[] }): Promise<string[]> => {
  const candidates = await prisma.localInferenceAttempt.findMany({ where: {
    state: { in: ['queued', 'leased', 'accepted'] },
    personalAuthority: { path: ['origin', 'kind'], equals: 'background' },
    ...('automationId' in scope ? { AND: [{ personalAuthority: {
      path: ['origin', 'automationId'], equals: scope.automationId } }] } : { hostId: { in: scope.hostIds } }),
  }, select: { id: true } })
  const fenced: string[] = []
  for (const candidate of candidates) {
    const changed = await prisma.$transaction(async tx => {
      const attempt = await tx.localInferenceAttempt.findUnique({ where: { id: candidate.id } })
      const authority = PersonalInferenceAuthoritySchema.safeParse(attempt?.personalAuthority)
      if (!attempt || !authority.success || authority.data.origin.kind !== 'background'
        || !attempt.rootReservationRunId || !['queued', 'leased', 'accepted'].includes(attempt.state)) return false
      const origin = authority.data.origin
      await lockRootInferenceReservationInTransaction(tx, attempt.rootReservationRunId)
      await lockLocalInferenceRun(tx, attempt.runId)
      const current = await tx.localInferenceAttempt.findUnique({ where: { id: attempt.id }, select: { state: true } })
      if (!current || !['queued', 'leased', 'accepted'].includes(current.state)) return false
      await acquireAgentToolPolicyLock(tx, authority.data.agent.id)
      const route = await tx.localInferenceHost.findUnique({ where: { id: attempt.hostId },
        select: { inferenceResourceId: true } })
      if (route?.inferenceResourceId) await tx.$queryRaw`SELECT id FROM local_inference_resources
        WHERE id = ${route.inferenceResourceId}::uuid FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM local_inference_hosts WHERE id = ${attempt.hostId}::uuid FOR SHARE`
      const host = await tx.localInferenceHost.findUnique({ where: { id: attempt.hostId } })
      const models = ObservedLocalModelSchema.array().safeParse(host?.inventory)
      await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${origin.automationId}::uuid FOR SHARE`
      const run = await tx.run.findUnique({ where: { id: attempt.runId } })
      const root = await tx.run.findUnique({ where: { id: authority.data.rootRunId },
        include: { thread: { select: { channelId: true } } } })
      const pin = PersonalInferenceRunSnapshotSchema.safeParse(run?.personalInferenceSnapshot)
      const model = pin.success && models.success && host?.role === 'chatgpt' && !host.pausedAt && !host.revokedAt
        ? models.data.find(item => item.name === pin.data.modelName && item.manifestDigest === pin.data.modelDigest
          && sameExecutorInferenceSource(item.inferenceSource, pin.data.inferenceSource)) : null
      const grant = pin.success && model && root?.triggerId === origin.automationId
        ? await readPersonalAutomationGrant(tx, { automationId: origin.automationId,
          principal: authority.data.principal, agentId: authority.data.agent.id, binding: pin.data,
          rootThreadId: root.threadId, rootChannelId: root.thread.channelId,
          // The receipt through the root's lineage: a continuation holds none of its own (D1).
          rootOccurrenceThreadId: (await resolveRunOccurrenceDelivery(tx, { runId: root.id,
            agentId: authority.data.agent.id, threadId: root.threadId,
            organizationId: authority.data.principal.organizationId }))?.runThreadId ?? null,
          backgroundConsentRevision: model.personalBackgroundConsentRevision ?? null,
          authorizationRevision: origin.authorizationRevision }) : null
      if (grant) return false
      // This shares acceptance's original locks. Accepted work retains unknown
      // liability; only work that never received durable acceptance becomes unused.
      await reconcilePersonalInferenceAttemptInterruption(tx, attempt.id)
      await notifyLocalInferenceAttempt(tx, { attemptId: attempt.id, hostId: attempt.hostId, event: 'cancelled' })
      return true
    })
    if (changed) fenced.push(candidate.id)
  }
  return fenced
}
