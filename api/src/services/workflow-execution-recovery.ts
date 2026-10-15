import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { canActorStartWorkflowRun, isWorkflowAdmin, loadWorkflowAdmissionActorContext,
  loadWorkflowExecutionActorContext } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { retryWorkflowRun } from './workflow-runs.js'
import { mapUoaMemberRole } from './uoa-roles.js'

/** A fresh admission keeps the starter's identity but never their stale role. */
const refreshRecoveryAuthority = async (
  prisma: PrismaClient,
  original: AuthorizedActionContext,
  installationId: string,
  requireAdministrator = false,
): Promise<AuthorizedActionContext> => {
  if (original.actor.actorType === 'service' && original.actor.actorId === installationId) return original
  if (original.actor.actorType !== 'user') throw new Error('Workflow recovery authority unavailable')
  const live = await resolveLiveEntitlementDecision(prisma, {
    organizationId: original.tenant.organizationId, userId: original.actor.actorId,
    uoaIdentity: original.actionContext.uoaIdentity,
  })
  if (live.status !== 'allowed') throw new Error('Workflow recovery authority unavailable')
  const entitlements = live.entitlements
  const role = entitlements.kind === 'uoa' ? mapUoaMemberRole(entitlements.organizationRole)
    : (await prisma.organizationMember.findFirst({ where: {
      organizationId: original.tenant.organizationId, userId: original.actor.actorId, deactivatedAt: null,
    }, select: { role: true } }))?.role
  if (!role || (entitlements.kind === 'uoa'
    && !entitlements.teamIds.includes(selectedTeamIdOf(original.tenant)))) {
    throw new Error('Workflow recovery team authority unavailable')
  }
  const refreshed: AuthorizedActionContext = { ...original,
    actor: { ...original.actor, roles: [role] },
    actionContext: { ...original.actionContext,
      ...(entitlements.kind === 'uoa' ? { uoaTeamRoles: { ...entitlements.teamRoles } } : {}) },
  }
  if (!await canActorStartWorkflowRun(prisma, refreshed, installationId)) {
    throw new Error('Workflow recovery installation authority unavailable')
  }
  if (requireAdministrator && !isWorkflowAdmin(refreshed)) {
    throw new Error('Workflow retry requester no longer has administration authority')
  }
  return refreshed
}

/** The old retry/operator mismatch failed before materializing or executing a step. */
export const sweepWorkflowExecutionIdentityFailures = async (prisma: PrismaClient): Promise<void> => {
  const failures = await prisma.workflowRun.findMany({
    where: { status: 'failed', summary: 'Workflow execution actor does not match its durable origin.',
      retries: { none: {} }, stepRuns: { none: {} } },
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], take: 50,
    select: { id: true, installationId: true, retriedFromWorkflowRunId: true },
  })
  for (const failure of failures) {
    try {
      const original = await refreshRecoveryAuthority(prisma,
        await loadWorkflowExecutionActorContext(prisma, failure.id), failure.installationId)
      if (failure.retriedFromWorkflowRunId) {
        await refreshRecoveryAuthority(prisma,
          await loadWorkflowAdmissionActorContext(prisma, failure.id), failure.installationId, true)
      }
      await retryWorkflowRun(prisma, {
        actor: { actorId: failure.installationId, actorType: 'service', roles: ['system'] },
        tenant: original.tenant,
        actionContext: { requestId: `workflow-identity-recovery:${failure.id}`, purpose: 'workflow.identity.recovery' },
      }, failure.id, { recovery: true, executionActorContext: original,
        reason: 'Recovering a workflow execution identity mismatch.' })
    } catch {
      // Admission may temporarily be full, or historical authority absent.
      // Preserve the failed record and rotate it behind other recoverable work.
      await prisma.workflowRun.updateMany({ where: { id: failure.id, status: 'failed' },
        data: { updatedAt: new Date(),
          errorMessage: 'Workflow recovery is waiting for current execution and requester authority or an overlap slot.' } })
    }
  }
}
