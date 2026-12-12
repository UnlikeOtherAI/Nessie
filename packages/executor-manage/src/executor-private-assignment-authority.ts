import { Prisma, type PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, prepareSavedActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { readExecutorSharingPeople, type PreparedExecutorSharingPeople } from './executor-sharing-people.js'

type Client = PrismaClient | Prisma.TransactionClient
const denied = () => new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED,
  'Current computer assignment authority is unavailable.')
const exact = (value: string | null | undefined): value is string => Boolean(value && value === value.trim())

/** A UUID AND its original subject identify a human grant. Neither is an alias. */
export const executorHumanAssignmentWhere = (
  userId: string, actor?: AuthorizedActionContext,
): Prisma.ExecutorPrivateAssignmentWhereInput => {
  const subject = actor?.actionContext.uoaIdentity?.subject ?? null
  return { principalKind: 'user', userId, invalidatedAt: null, userUoaSubject: subject,
    user: { uoaSub: subject } }
}

/** Writes re-admit the same original through its application-owned factory, before locks. */
export const prepareExecutorAssignmentActor = async (
  prisma: Client, actor: AuthorizedActionContext,
): Promise<AuthorizedActionContext> => {
  const org = await prisma.organization.findUnique({ where: { id: actor.tenant.organizationId },
    select: { externalOrgId: true } })
  if (!org || actor.actor.actorType !== 'user') throw denied()
  if (org.externalOrgId === null) {
    if (actor.actionContext.uoaIdentity) throw denied()
    const principal = await prisma.user.findUnique({ where: { id: actor.actor.actorId }, select: { uoaSub: true } })
    if (principal?.uoaSub !== null) throw denied()
    return actor
  }
  if (!exact(org.externalOrgId)) throw denied()
  const current = await prepareSavedActorHumanAuthority(actor, actor, { fresh: true })
  if (!current.actorContext) throw denied()
  return current.actorContext
}

/** Hold mutable references through commit; generic admission consumes original custody under lock. */
export const lockExecutorAssignmentAuthority = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, targetIds: readonly string[] = [],
): Promise<void> => {
  const org = await tx.organization.findUnique({ where: { id: actor.tenant.organizationId },
    select: { externalOrgId: true } })
  if (!org) throw denied()
  if ((org.externalOrgId !== null && !exact(org.externalOrgId)) || !actor.tenant.teamId) throw denied()
  await tx.$queryRaw(Prisma.sql`SELECT id FROM organizations
    WHERE id = ${actor.tenant.organizationId}::uuid FOR SHARE`)
  await tx.$queryRaw(Prisma.sql`SELECT id FROM projects
    WHERE id = (SELECT project_id FROM teams WHERE id = ${actor.tenant.teamId}::uuid) FOR SHARE`)
  await tx.$queryRaw(Prisma.sql`SELECT id FROM teams WHERE id = ${actor.tenant.teamId}::uuid FOR SHARE`)
  const ids = [...new Set([actor.actor.actorId, ...targetIds])].sort()
  await tx.$queryRaw(Prisma.sql`SELECT id FROM users WHERE id IN (${Prisma.join(ids.map(id =>
    Prisma.sql`${id}::uuid`))}) ORDER BY id FOR SHARE`)
  const [currentOrg, principal, team] = await Promise.all([
    tx.organization.findUnique({ where: { id: actor.tenant.organizationId }, select: { externalOrgId: true } }),
    tx.user.findUnique({ where: { id: actor.actor.actorId }, select: { uoaSub: true } }),
    tx.team.findFirst({ where: { id: actor.tenant.teamId, systemManaged: false,
      project: { organizationId: actor.tenant.organizationId } }, select: { externalOrgId: true,
        externalTeamId: true } }),
  ])
  if (!currentOrg || !team || currentOrg.externalOrgId !== org.externalOrgId) throw denied()
  if (currentOrg.externalOrgId === null) {
    if (actor.actionContext.uoaIdentity || principal?.uoaSub !== null
      || team.externalOrgId !== null || team.externalTeamId !== null) throw denied()
    await tx.$queryRaw(Prisma.sql`SELECT id FROM organization_members
      WHERE organization_id = ${actor.tenant.organizationId}::uuid
      AND user_id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR SHARE`)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM team_members
      WHERE team_id = ${actor.tenant.teamId}::uuid
      AND user_id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR SHARE`)
    return
  }
  if (!exact(currentOrg.externalOrgId) || !exact(principal?.uoaSub)
    || principal.uoaSub !== actor.actionContext.uoaIdentity?.subject
    || team.externalOrgId !== currentOrg.externalOrgId
    || team.externalTeamId !== actor.actionContext.uoaIdentity?.teamId) throw denied()
  const current = await consumeActorHumanAuthority(tx, actor)
  if (current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
    || !current.entitlements.teamIds.includes(actor.tenant.teamId)) throw denied()
}

/** The prepared directory is the fresh exact-team UOA answer, never a membership mirror. */
export const executorAssignmentTargetSubject = async (
  tx: Client, actor: AuthorizedActionContext, userId: string, prepared?: PreparedExecutorSharingPeople,
): Promise<string | null> => {
  const org = await tx.organization.findUnique({ where: { id: actor.tenant.organizationId },
    select: { externalOrgId: true } })
  if (!org || !actor.tenant.teamId) throw denied()
  const target = await tx.user.findUnique({ where: { id: userId }, select: { uoaSub: true } })
  if (org.externalOrgId !== null) {
    if (!exact(org.externalOrgId) || !exact(target?.uoaSub)) throw denied()
    const people = readExecutorSharingPeople(prepared, actor)
    const person = people.find(entry => entry.userId === userId && entry.uoaSub === target.uoaSub)
    if (!person || people.filter(entry => entry.uoaSub === target.uoaSub).length !== 1) throw denied()
    return target.uoaSub
  }
  if (actor.actionContext.uoaIdentity || target?.uoaSub !== null) throw denied()
  const member = await tx.organizationMember.findFirst({ where: { organizationId: actor.tenant.organizationId,
    userId, deactivatedAt: null }, select: { id: true } })
  if (!member) throw denied()
  return null
}

/** Management may remove an inactive historical grant without admitting its former recipient. */
export const currentExecutorAssignmentPeople = async (
  prisma: Client, actor: AuthorizedActionContext, executorId: string, prepared?: PreparedExecutorSharingPeople,
) => {
  const org = await prisma.organization.findUnique({ where: { id: actor.tenant.organizationId },
    select: { externalOrgId: true } })
  if (!org || (org.externalOrgId !== null && !exact(org.externalOrgId))) throw denied()
  const people = org.externalOrgId !== null ? readExecutorSharingPeople(prepared, actor) : null
  const eligible = people?.filter(person => exact(person.uoaSub))
  if (eligible && eligible.length === 0) return []
  return prisma.executorPrivateAssignment.findMany({ where: { executorId, principalKind: 'user', invalidatedAt: null,
    ...(eligible ? { OR: eligible.map(person => ({
      userId: person.userId, userUoaSubject: person.uoaSub!, user: { uoaSub: person.uoaSub! },
    })) } : { userUoaSubject: null, user: { uoaSub: null, organizationMembers: { some: {
      organizationId: actor.tenant.organizationId, deactivatedAt: null,
    } } } }),
  }, orderBy: { createdAt: 'asc' }, select: { id: true, userId: true, role: true, userUoaSubject: true } })
}
