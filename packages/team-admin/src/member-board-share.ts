import { Prisma, type PrismaClient } from '@prisma/client'
import { isFullUoaRole, type AuthorizedActionContext, type BoardShareAccess } from '@nessie/schemas'
import { RESOURCE_SHARE_AUDIT_SELECT, writeResourceShareLifecycleAudit } from './resource-share-audit.js'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { canActorEditProjectBoards } from './resource-authority.js'

type Destination = { externalOrgId: string; externalTeamId: string; organizationId: string; teamId: string }

/** The caller has just qualified the destination through the person's current UOA directory. */
export const saveMemberBoardShare = async (
  db: PrismaClient,
  actor: AuthorizedActionContext,
  projectId: string,
  boardId: string,
  target: Destination,
  access: BoardShareAccess | null,
  previousAccess: BoardShareAccess | null,
) => {
  const identity = actor.actionContext.uoaIdentity
  if (!identity || actor.actor.actorType !== 'user' || target.teamId === actor.tenant.teamId) return false
  return db.$transaction(async (tx) => {
    const member = await consumeActorHumanAuthority(tx, actor)
    if (
      !actor.tenant.teamId ||
      member.status !== 'allowed' ||
      member.entitlements.kind !== 'uoa' ||
      !member.entitlements.teamIds.includes(actor.tenant.teamId) ||
      !isFullUoaRole(member.entitlements.teamRoles[identity.teamId])
    )
      return false
    const canEdit = await canActorEditProjectBoards(tx, actor, projectId)
    // Exclude a live verifier before waiting for the board. It holds both rows
    // FOR SHARE and needs to upgrade the project when it writes the sandbox task.
    const [source] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT b.id FROM projects p JOIN teams t ON t.id = p.team_id
      JOIN boards b ON b.project_id = p.id
      WHERE b.id = ${boardId}::uuid AND b.project_id = ${projectId}::uuid
        AND p.organization_id = ${actor.tenant.organizationId}::uuid AND b.organization_id = p.organization_id
        AND p.team_id = ${actor.tenant.teamId}::uuid AND t.external_org_id = ${identity.organizationId}
        AND t.external_team_id = ${identity.teamId} AND NOT t.system_managed AND NOT p.channel_root
        AND p.deleted_at IS NULL AND p.archived_at IS NULL AND b.archived_at IS NULL
        AND ((p.visibility = 'public' AND NOT EXISTS (SELECT 1 FROM guest_setups g
          WHERE g.team_id = t.id AND g.user_id = ${actor.actor.actorId}::uuid))
            OR EXISTS (SELECT 1 FROM project_members pm
          WHERE pm.project_id = p.id AND pm.user_id = ${actor.actor.actorId}::uuid) OR ${canEdit})
      FOR NO KEY UPDATE OF p FOR SHARE OF t FOR UPDATE OF b
    `)
    if (!source || !actor.tenant.teamId) return false
    if (access && access !== 'read' && !canEdit) return false
    const prior = await tx.resourceShare.findFirst({
      where: {
        scope: 'board',
        boardId,
        recipientTeamId: target.teamId,
        status: { in: ['pending', 'active'] },
      },
    })
    if (prior && (!prior.memberManaged || prior.health !== 'healthy' || prior.status !== 'active'))
      return false
    if ((prior?.effectiveAccess ?? null) === access) return true
    if ((prior?.effectiveAccess ?? null) !== previousAccess) return false
    await tx.boardSharePublication.upsert({
      where: { boardId },
      update: {},
      create: { boardId, projectId, sourceOrganizationId: actor.tenant.organizationId },
    })
    const revision = (prior?.revision ?? 0) + 1
    const now = new Date()
    const row = prior
      ? await tx.resourceShare.update({
          where: { id: prior.id, revision: prior.revision },
          data: access
            ? {
                revision,
                effectiveRevision: revision,
                proposedRevision: revision,
                proposedAccess: access,
                effectiveAccess: access,
              }
            : {
                revision,
                status: 'revoked',
                revokedAt: now,
                revokedByActingOrgRef: identity.organizationId,
                revokedBySubject: identity.subject,
              },
          select: RESOURCE_SHARE_AUDIT_SELECT,
        })
      : await tx.resourceShare.create({
          data: {
            memberManaged: true,
            scope: 'board',
            boardId,
            targetBoardId: boardId,
            projectId,
            sourceOrganizationId: actor.tenant.organizationId,
            sourceTeamId: actor.tenant.teamId,
            sourceExternalOrgId: identity.organizationId,
            sourceExternalTeamId: identity.teamId,
            recipientOrganizationId: target.organizationId,
            recipientTeamId: target.teamId,
            recipientExternalOrgId: target.externalOrgId,
            recipientExternalTeamId: target.externalTeamId,
            proposedAccess: access!,
            effectiveAccess: access!,
            effectiveRevision: revision,
            status: 'active',
            createdBySubject: identity.subject,
            createdByActingOrgRef: identity.organizationId,
            acceptedBySubject: identity.subject,
            acceptedByActingOrgRef: target.externalOrgId,
            acceptedAt: now,
          },
          select: RESOURCE_SHARE_AUDIT_SELECT,
        })
    await writeResourceShareLifecycleAudit(
      tx,
      row,
      'board.sharing.updated',
      {
        actorId: actor.actor.actorId,
        actorOrganizationRef: identity.organizationId,
        actorSubject: identity.subject,
        requestId: actor.actionContext.requestId,
      },
      actor.actionContext.requestId,
      {
        previousAccess: prior?.effectiveAccess ?? null,
        previousStatus: prior?.status ?? null,
        reasonCode: access ? 'member_shared_board' : 'member_revoked_board',
      },
    )
    return true
  })
}
