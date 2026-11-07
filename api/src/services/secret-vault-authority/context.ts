import type { Prisma, PrismaClient } from '@prisma/client'
import {
  actorHumanAssuranceResolver, consumeActorHumanAuthority, prepareSavedActorHumanAuthority,
} from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { resolveOrganizationAdministrationAccess, type UoaRosterDeps } from '@nessie/team-admin'
import { requestUoaReadOf } from '../request-uoa-read.js'

export type VaultAuthorityDb = PrismaClient | Prisma.TransactionClient

export class SecretVaultAuthorityError extends Error {
  constructor(readonly status: 403 | 503 = 403) {
    super(status === 503
      ? 'UnlikeOtherAI could not verify your access. Please retry.'
      : 'Your current access could not be verified. Refresh and try again.')
    this.name = 'SecretVaultAuthorityError'
  }
}

type Standing = Readonly<{
  actorId: string
  organizationId: string
  teamId: string
  subject: string | null
  isOrganizationAdmin: boolean
}>

const bindingOf = (actor: AuthorizedActionContext): string => JSON.stringify([
  actor.actor.actorType, actor.actor.actorId, actor.tenant, actor.actionContext.effectiveUserId,
  actor.actionContext.teamId, actor.actionContext.uoaIdentity,
])

/** Operation-local, nonserializable standing. An actor id or asserted role cannot mint it. */
class VaultAuthority {
  readonly #binding: string
  readonly #deadline: number
  constructor(readonly actor: AuthorizedActionContext, readonly standing: Standing, deadline: number) {
    this.#binding = bindingOf(actor)
    this.#deadline = deadline
    Object.freeze(standing)
    Object.freeze(this)
  }

  async read(prisma: VaultAuthorityDb): Promise<Standing> {
    if (this.#deadline <= Date.now() || this.#binding !== bindingOf(this.actor)) throw new SecretVaultAuthorityError()
    const organization = await prisma.organization.findUnique({ where: { id: this.standing.organizationId },
      select: { externalOrgId: true } })
    if (!organization || (organization.externalOrgId !== null && !organization.externalOrgId.trim())
      || (organization.externalOrgId === null) !== (this.standing.subject === null)) {
      throw new SecretVaultAuthorityError()
    }
    const current = await consumeActorHumanAuthority(prisma, this.actor)
    if (current.status !== 'allowed') throw new SecretVaultAuthorityError(current.status === 'unavailable' ? 503 : 403)
    const { entitlements } = current
    if (entitlements.organizationId !== this.standing.organizationId || entitlements.userId !== this.standing.actorId
      || (this.standing.subject !== null && (entitlements.kind !== 'uoa'
        || !entitlements.teamIds.includes(this.standing.teamId)
        || (this.standing.isOrganizationAdmin && !isAdminRole(entitlements.organizationRole))))) {
      throw new SecretVaultAuthorityError()
    }
    if (this.standing.subject === null) {
      if (entitlements.kind !== 'local') throw new SecretVaultAuthorityError()
      const member = await prisma.organizationMember.findFirst({ where: {
        organizationId: this.standing.organizationId, userId: this.standing.actorId, deactivatedAt: null,
      }, select: { role: true } })
      if (!member || isAdminRole(member.role) !== this.standing.isOrganizationAdmin) {
        throw new SecretVaultAuthorityError()
      }
      if (!this.standing.isOrganizationAdmin && !await prisma.teamMember.findFirst({ where: {
        teamId: this.standing.teamId, userId: this.standing.actorId,
      }, select: { id: true } })) throw new SecretVaultAuthorityError()
    }
    return this.standing
  }
}

export type SecretVaultAuthority = VaultAuthority

/** Reuse selected-team admission; mutations refresh through its original application factory. */
export const prepareSecretVaultAuthority = async (
  prisma: VaultAuthorityDb, source: AuthorizedActionContext,
  options: { fresh?: boolean; rosterDeps?: UoaRosterDeps } = {},
): Promise<SecretVaultAuthority> => {
  if (source.actor.actorType !== 'user' || !source.tenant.teamId
    || (source.actionContext.effectiveUserId && source.actionContext.effectiveUserId !== source.actor.actorId)
    || (source.actionContext.teamId && source.actionContext.teamId !== source.tenant.teamId)) {
    throw new SecretVaultAuthorityError()
  }
  const { organizationId, teamId } = source.tenant
  const [organization, team] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, select: { externalOrgId: true } }),
    prisma.team.findFirst({ where: { id: teamId, project: { organizationId }, systemManaged: false },
      select: { externalOrgId: true, externalTeamId: true } }),
  ])
  if (!organization || !team) throw new SecretVaultAuthorityError()
  // Empty strings differ from SQL NULL but generic admission historically treats them as local.
  // A malformed configured binding is never an explicit local-install choice.
  if (organization.externalOrgId !== null && !organization.externalOrgId.trim()) throw new SecretVaultAuthorityError()
  let actor = source
  if (options.fresh) {
    const prepared = await prepareSavedActorHumanAuthority(source, source, { fresh: true })
    if (!prepared.actorContext) throw new SecretVaultAuthorityError(
      prepared.decision.status === 'unavailable' ? 503 : 403)
    actor = prepared.actorContext
  }
  const current = await consumeActorHumanAuthority(prisma, actor)
  if (current.status !== 'allowed') throw new SecretVaultAuthorityError(current.status === 'unavailable' ? 503 : 403)
  const { entitlements } = current
  if (entitlements.organizationId !== organizationId || entitlements.userId !== actor.actor.actorId) {
    throw new SecretVaultAuthorityError()
  }
  let subject: string | null = null
  let isOrganizationAdmin = false
  if (organization.externalOrgId) {
    const identity = actor.actionContext.uoaIdentity
    if (entitlements.kind !== 'uoa' || !identity?.subject || !entitlements.teamIds.includes(teamId)
      || identity.organizationId !== organization.externalOrgId || team.externalOrgId !== organization.externalOrgId
      || identity.teamId !== team.externalTeamId) throw new SecretVaultAuthorityError()
    const access = await resolveOrganizationAdministrationAccess({ actorContext: actor, organization }, {
      ...options.rosterDeps, assuranceResolver: actorHumanAssuranceResolver(actor),
      ...(!options.fresh ? { uoaReadScope: requestUoaReadOf(source) } : {}),
    })
    if (access.status === 'unavailable') throw new SecretVaultAuthorityError(503)
    subject = identity.subject
    isOrganizationAdmin = access.status === 'allowed' && isAdminRole(entitlements.organizationRole)
  } else {
    if (entitlements.kind !== 'local' || actor.actionContext.uoaIdentity || team.externalOrgId || team.externalTeamId) {
      throw new SecretVaultAuthorityError()
    }
    const member = await prisma.organizationMember.findFirst({ where: {
      organizationId, userId: actor.actor.actorId, deactivatedAt: null,
    }, select: { role: true } })
    if (!member) throw new SecretVaultAuthorityError()
    isOrganizationAdmin = isAdminRole(member.role)
  }
  const result = new VaultAuthority(actor, { actorId: actor.actor.actorId, organizationId, teamId,
    subject, isOrganizationAdmin }, Math.min(Date.now() + 30_000, current.recheckBy?.getTime() ?? Infinity))
  await result.read(prisma)
  return result
}

export const readSecretVaultAuthority = async (
  prisma: VaultAuthorityDb, authority: SecretVaultAuthority,
): Promise<Standing> => {
  if (!(authority instanceof VaultAuthority)) throw new SecretVaultAuthorityError()
  return authority.read(prisma)
}
