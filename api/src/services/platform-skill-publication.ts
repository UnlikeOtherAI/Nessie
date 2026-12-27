import { canUseTeamSection, selectedTeamIdOf } from '@nessie/db'
import { applyPlatformSkillPublication, PlatformSkillError } from '@nessie/knowledge'
import { CatalogContentReviewError, consumeActorHumanAuthority } from '@nessie/runtime'
import { APPROVAL_ACTIONS, AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import type { ApprovalRequest, Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { replayableUoaIdentity } from './mcp-agent/agent-credential.js'
import { standingTeamIdentity } from './mcp-agent/agent-teams.js'
import { pairedApprovalActorWithRoles } from './mcp-agent/approval-authority.js'
import { recheckAgentTeamAccess } from './mcp-agent/agent-write-access.js'

const id = z.string().uuid()
export const publicationPins = z.object({ skillId: id, revision: z.number().int().nonnegative(),
  digest: z.string().regex(/^[0-9a-f]{64}$/), reviewId: id, publishedReleaseId: id.nullable() }).strict()

const denied = { error: 'APPROVER_REQUIRED' as const }
const changed = { error: 'PUBLICATION_CHANGED' as const }

// Recheck the requester's stored grant independently of the signed-in person's
// current authority. In particular, a paired app may not decide its own request.
async function currentGrant(tx: Prisma.TransactionClient, actor: AuthorizedActionContext, request: ApprovalRequest) {
  const { agentAccessCredentialId: credentialId, projectId, teamId } = request
  if (!credentialId || !projectId || !teamId) return false
  const admission = await consumeActorHumanAuthority(tx, actor)
  if (admission.status !== 'allowed') return false
  const operator = pairedApprovalActorWithRoles(actor, admission)
  if (!operator || !await canUseTeamSection(tx, operator, 'admin')) return false
  await tx.$queryRaw`SELECT id FROM agent_access_credentials WHERE id = ${credentialId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT team_id FROM agent_access_credential_teams WHERE credential_id = ${credentialId}::uuid
    AND team_id = ${teamId}::uuid FOR SHARE`
  const grant = await tx.agentAccessCredential.findUnique({ where: { id: credentialId },
    select: { userId: true, uoaIdentity: true, teamId: true, allTeams: true,
      teams: { where: { teamId }, select: { uoaIdentity: true } } } })
  if (!grant || grant.userId !== actor.actor.actorId) return false
  const selected = actor.actionContext.uoaIdentity
  const origin = replayableUoaIdentity(grant.uoaIdentity)
  const fixed = grant.teamId === teamId ? origin : replayableUoaIdentity(grant.teams[0]?.uoaIdentity)
  // Like MCP admission, try the selected team's explicit grant first. A
  // withdrawn team proof does not also withdraw an independent standing grant.
  const proofs = [fixed]
  if (grant.allTeams && origin && selected && grant.teamId !== teamId) {
    proofs.push(standingTeamIdentity(origin, selected.organizationId, selected.teamId))
  }
  for (const proof of proofs) {
    if (selected?.subject !== proof?.subject) continue
    const requester = AuthorizedActionContextSchema.safeParse({ ...operator, tenant: { ...operator.tenant, projectId },
      actionContext: { ...operator.actionContext, agentCredentialId: credentialId, uoaIdentity: proof } })
    if (!requester.success) continue
    const live = await recheckAgentTeamAccess(tx, requester.data, 'approvals_write', 'agents_write')
    if (live && await canUseTeamSection(tx, live, 'admin')) {
      // Credential or team locks may themselves have waited past sign-in expiry.
      const fresh = await consumeActorHumanAuthority(tx, actor)
      return fresh.status === 'allowed' && !!pairedApprovalActorWithRoles(actor, fresh)
    }
  }
  return false
}

export function signedInSkillApprover(actor: AuthorizedActionContext, request: ApprovalRequest) {
  const { actor: person, actionContext: origin } = actor
  return person.actorType === 'user' && !origin.agentCredentialId && !origin.machinePurpose
    && !origin.agentId && !origin.toolId && !!request.agentAccessCredentialId
    && request.requesterId === request.agentAccessCredentialId && request.requiredApproverUserId === person.actorId
    && request.organizationId === actor.tenant.organizationId && !!request.teamId
    && request.teamId === selectedTeamIdOf(actor.tenant)
}

/** Consume the decision and release once, or commit neither. No effect worker replays this command. */
export async function decideSkillPublication(prisma: PrismaClient, row: ApprovalRequest,
  actor: AuthorizedActionContext, data: Prisma.ApprovalRequestUpdateManyMutationInput) {
  const parsed = publicationPins.safeParse(row.context)
  if (!parsed.success || !signedInSkillApprover(actor, row)) return denied
  const { skillId, revision, ...pins } = parsed.data
  try {
    return await prisma.$transaction(async tx => {
      const where: Prisma.ApprovalRequestWhereInput = {
        id: row.id, action: APPROVAL_ACTIONS.platformSkillPublish, status: 'pending',
        requesterId: row.requesterId, requiredApproverUserId: actor.actor.actorId,
        agentAccessCredentialId: row.agentAccessCredentialId, organizationId: row.organizationId,
        projectId: row.projectId, teamId: row.teamId, context: { equals: parsed.data },
      }
      const result = await tx.approvalRequest.updateMany({ where: { ...where, expiresAt: { gt: new Date() } },
        data: { ...data, effectRetryAt: null, effectCompletedAt: new Date() } })
      if (!result.count || data.status !== 'approved') return result
      const published = await applyPlatformSkillPublication(tx, actor.actor.actorId, skillId, revision,
        { ...pins, recheck: async current => {
          if (!await currentGrant(current, actor, row)) throw new PlatformSkillError(403, 'Access changed.')
          if (row.expiresAt <= new Date()) throw new PlatformSkillError(409, 'Request expired.')
        } })
      await tx.approvalRequest.update({ where: { id: row.id },
        data: { context: { ...parsed.data, releasedId: published.releaseId } } })
      return result
    })
  } catch (error) {
    if (error instanceof PlatformSkillError || error instanceof CatalogContentReviewError) {
      if (error.status === 403) return denied
      if (error.status === 409 || error.status === 404) {
        await prisma.approvalRequest.updateMany({ where: { id: row.id, status: 'pending' },
          data: { status: 'expired', resolvedAt: new Date() } })
        return changed
      }
    }
    throw error
  }
}
