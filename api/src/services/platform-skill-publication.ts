import { canUseTeamSection, selectedTeamIdOf, updateApprovalCardsStatus } from '@nessie/db'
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
async function currentOperator(tx: Prisma.TransactionClient, actor: AuthorizedActionContext) {
  const admission = await consumeActorHumanAuthority(tx, actor)
  if (admission.status !== 'allowed') return null
  const person = pairedApprovalActorWithRoles(actor, admission)
  return person && await canUseTeamSection(tx, person, 'admin') ? person : null
}

// Recheck the requester's stored grant independently of the signed-in person's
// current authority. In particular, a paired app may not decide its own request.
type GrantLocks = { custody?: Set<string> }
async function currentGrant(tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  request: ApprovalRequest, locks: GrantLocks) {
  const { agentAccessCredentialId: credentialId, projectId, teamId } = request
  if (!credentialId || !projectId || !teamId) return false
  const operator = await currentOperator(tx, actor)
  if (!operator) return false
  const read = () => tx.agentAccessCredential.findUnique({ where: { id: credentialId },
    select: { userId: true, uoaIdentity: true, teamId: true, allTeams: true,
      teams: { where: { teamId }, select: { uoaIdentity: true } } } })
  if (!locks.custody) {
    const before = await read()
    if (!before || before.userId !== actor.actor.actorId) return false
    // Revocation locks UOA custody before the paired credential. Lock both
    // possible proofs in order, then resolve the selected grant again.
    const ids = [before.uoaIdentity, before.teams[0]?.uoaIdentity]
      .flatMap(value => replayableUoaIdentity(value)?.assuranceCredentialId ?? [])
    locks.custody = new Set<string>()
    for (const proofId of [...new Set(ids)].sort()) {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM uoa_assurance_credentials
        WHERE id = ${proofId}::uuid FOR SHARE`
      if (rows.length) locks.custody.add(proofId)
    }
    await tx.$queryRaw`SELECT id FROM agent_access_credentials WHERE id = ${credentialId}::uuid FOR SHARE`
    await tx.$queryRaw`SELECT team_id FROM agent_access_credential_teams WHERE credential_id = ${credentialId}::uuid
      AND team_id = ${teamId}::uuid FOR SHARE`
  }
  const grant = await read()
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
    // Local teams have no UOA identity on either side. A UOA proof
    // introduced while waiting for the credential is never used unlocked.
    if (selected?.subject !== proof?.subject) continue
    if (proof?.assuranceCredentialId && !locks.custody.has(proof.assuranceCredentialId)) continue
    const requester = AuthorizedActionContextSchema.safeParse({ ...operator, tenant: { ...operator.tenant, projectId },
      actionContext: { ...operator.actionContext, agentCredentialId: credentialId, uoaIdentity: proof } })
    if (!requester.success) continue
    const live = await recheckAgentTeamAccess(tx, requester.data, 'approvals_write', 'agents_write')
    if (live && await canUseTeamSection(tx, live, 'admin')) return true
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
  const where: Prisma.ApprovalRequestWhereInput = {
    id: row.id, expiresAt: row.expiresAt, action: APPROVAL_ACTIONS.platformSkillPublish, status: 'pending',
    requesterId: row.requesterId, requiredApproverUserId: actor.actor.actorId,
    agentAccessCredentialId: row.agentAccessCredentialId, organizationId: row.organizationId,
    projectId: row.projectId, teamId: row.teamId, context: { equals: parsed.data },
  }
  try {
    return await prisma.$transaction(async tx => {
      const result = await tx.approvalRequest.updateMany({ where,
        data: { ...data, effectRetryAt: null, effectCompletedAt: new Date() } })
      if (!result.count) return result
      if (row.expiresAt <= new Date()) throw new PlatformSkillError(409, 'Request expired.')
      if (data.status !== 'approved' && data.status !== 'rejected') throw new PlatformSkillError(403, 'Invalid decision.')
      const locks: GrantLocks = {}
      if (data.status === 'approved') {
        const published = await applyPlatformSkillPublication(tx, actor.actor.actorId, skillId, revision,
          { ...pins, recheck: async current => {
            if (!await currentGrant(current, actor, row, locks)) throw new PlatformSkillError(403, 'Access changed.')
          } })
        await tx.approvalRequest.update({ where: { id: row.id },
          data: { context: { ...parsed.data, releasedId: published.releaseId } } })
      }
      await updateApprovalCardsStatus(tx, { approvalId: row.id, status: data.status })
      // Even the final user, page or card write may wait past the operator's
      // admission. A refusal rolls the claim, card and any release back together.
      if (data.status === 'approved' && !await currentGrant(tx, actor, row, locks)) {
        throw new PlatformSkillError(403, 'Access changed.')
      }
      if (!await currentOperator(tx, actor)) throw new PlatformSkillError(403, 'Sign in again.')
      if (row.expiresAt <= new Date()) throw new PlatformSkillError(409, 'Request expired.')
      return result
    })
  } catch (error) {
    if (!(error instanceof PlatformSkillError || error instanceof CatalogContentReviewError)) throw error
    if (error.status === 403) return denied
    if (error.status !== 409 && error.status !== 404) throw error
  }

  // A changed category or deleted skill may have failed before the operator
  // check. Changing the request and its card still needs a live decision.
  try {
    return await prisma.$transaction(async tx => {
      const result = await tx.approvalRequest.updateMany({ where, data: { status: 'expired', resolvedAt: new Date() } })
      if (!result.count) return result
      await updateApprovalCardsStatus(tx, { approvalId: row.id, status: 'expired' })
      const expired = await tx.approvalRequest.findUniqueOrThrow({ where: { id: row.id } })
      if (!await currentOperator(tx, actor)) throw new PlatformSkillError(403, 'Sign in again.')
      const error = expired.expiresAt <= new Date() ? 'EXPIRED' as const : 'PLATFORM_SKILL_CHANGED' as const
      return { error, expired }
    })
  } catch (error) {
    if (error instanceof PlatformSkillError && error.status === 403) return denied
    throw error
  }
}
