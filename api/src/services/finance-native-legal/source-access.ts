import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { canAccessAttachment, type AttachmentAccessRow } from '@nessie/dashboard'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { financeDraftFileSource } from '../finance-drafts/files.js'

/** Consume the original opaque carrier, then reuse the canonical file predicate.
 * Passing current entitlements prevents that reader from refreshing UOA over HTTP under native locks.
 * SMS business submissions have a different management authority and are outside this source workflow.
 */
export async function canReadLegalSourceFile(db: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext, file: AttachmentAccessRow): Promise<boolean> {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId || !financeDraftFileSource(file)) return false
  if (await db.smsDocument.findFirst({ where: { attachmentId: file.id }, select: { id: true } })) return false
  const current = await consumeActorHumanAuthority(db, actor)
  if (current.status !== 'allowed') return false
  // The canonical predicate's signature is PrismaClient; its implementation uses delegates only.
  return canAccessAttachment(db as PrismaClient, file, {
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId, userId: actor.actor.actorId,
    sourceActor: actor, liveEntitlements: current.entitlements,
    uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles,
  })
}
