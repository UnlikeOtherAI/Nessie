import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { isAdminRole } from '@nessie/schemas'
import {
  resolveLiveEntitlementDecision, UoaEntitlementAuthorizationError, type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import { listLiveTeamPeopleWithNames, readUoaTeamName, type UoaRosterDeps } from '@nessie/team-admin'
import { websiteChatNotFound } from './errors.js'
import {
  prepareWebsiteChatAuthority, assertWebsiteChatEndpointAuthority, type WebsiteChatAuthority,
} from './authority.js'

export type WebsiteChatIdentityDeps = {
  entitlements?: ResolveLiveEntitlementsDeps
  roster?: UoaRosterDeps
}
export type WebsiteChatIdentity = WebsiteChatAuthority & {
  endpointId: string
  teamName: string | null
  crmIdentity: { userId: string; name: string | null } | null
}

/** Live labels are response-only. Finish provider I/O before taking an endpoint lock. */
export const prepareWebsiteChatIdentity = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpointId: string, deps: WebsiteChatIdentityDeps = {},
): Promise<WebsiteChatIdentity> => {
  const teamId = actor.tenant.teamId
  if (actor.actor.actorType !== 'user' || !teamId) throw new UoaEntitlementAuthorizationError('denied')
  const subject = { organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
    uoaIdentity: actor.actionContext.uoaIdentity }
  const decision = await resolveLiveEntitlementDecision(prisma, subject, deps.entitlements)
  if (decision.status !== 'allowed') throw new UoaEntitlementAuthorizationError(decision.status)
  if (decision.entitlements.kind === 'uoa' && (!decision.entitlements.teamIds.includes(teamId)
    || !isAdminRole(decision.entitlements.organizationRole))) throw new UoaEntitlementAuthorizationError('denied')
  const endpoint = await prisma.commsEndpoint.findFirst({ where: {
    id: endpointId, organizationId: subject.organizationId, teamId, provider: 'web',
    grants: { some: { userId: subject.userId, role: 'manager' } },
  }, select: { team: { select: { name: true, externalOrgId: true, externalTeamId: true } },
    websiteChat: { select: { crmIdentityUserId: true } } } })
  if (!endpoint?.websiteChat) throw websiteChatNotFound()
  let teamName = endpoint.team.name
  if (decision.entitlements.kind === 'uoa') {
    const { externalOrgId, externalTeamId } = endpoint.team
    if (!externalOrgId || !externalTeamId || !subject.uoaIdentity) throw new UoaEntitlementAuthorizationError('denied')
    teamName = await readUoaTeamName({ externalOrgId, externalTeamId }, subject.uoaIdentity, deps.roster)
  }
  const userId = endpoint.websiteChat.crmIdentityUserId
  const people = userId ? await listLiveTeamPeopleWithNames(prisma, { ...subject, teamId }, deps.roster) : []
  const crmIdentity = userId
    ? { userId, name: people.find(person => person.userId === userId)?.displayName ?? null } : null
  // Prepare last: label/profile latency must not consume or renew the receipt's lifetime.
  const authority = await prepareWebsiteChatAuthority(prisma, actor, deps.entitlements)
  const result = { ...authority, endpointId, teamName, crmIdentity }
  await assertWebsiteChatIdentity(prisma, result)
  return result
}

/** Recheck exact scope and local epoch after a write's endpoint lock; this performs no provider I/O. */
export const assertWebsiteChatIdentity = async (
  client: PrismaClient | Prisma.TransactionClient, identity: WebsiteChatIdentity,
): Promise<void> => {
  await assertWebsiteChatEndpointAuthority(client, identity, identity.endpointId)
  const { actor, endpointId } = identity
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const teamId = actor.tenant.teamId
  const endpoint = await client.commsEndpoint.findFirst({ where: {
    id: endpointId, organizationId, teamId, provider: 'web',
    grants: { some: { userId, role: 'manager' } },
  }, select: { websiteChat: { select: { crmIdentityUserId: true } } } })
  if (!endpoint?.websiteChat || endpoint.websiteChat.crmIdentityUserId !== (identity.crmIdentity?.userId ?? null)) {
    throw new UoaEntitlementAuthorizationError('denied')
  }
}
