import type { PrismaClient, Prisma } from '@prisma/client'
import { TeamIdSchema, UoaSessionIdentitySchema, type PersonalInferencePrincipal } from '@nessie/schemas'
import { readUoaOrganizationRoleContext } from './uoa-role-capabilities.js'
import type { NessieConfig } from '@nessie/config'
import type { UoaRosterDeps } from './uoa-org-request.js'

/** No email/profile or persisted UOA membership is an authority for this projection. */
export const resolveExecutorPersonalPrincipal = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { executorId: string; connectionEpoch: string; serverOrigin: string; config: NessieConfig;
    capturedIdentity?: { value: unknown } },
  deps: UoaRosterDeps = {},
): Promise<PersonalInferencePrincipal> => {
  if (!['local', 'selfHosted'].includes(input.config.mode)) throw new Error('CHATGPT_DEPLOYMENT_UNAVAILABLE')
  const executor = await prisma.executor.findFirst({ where: { id: input.executorId, status: 'online', removedAt: null },
    select: { activeConnectionEpoch: true, organizationId: true, pairingOwnerUserId: true,
      pairingTeamId: true, pairingUoaIdentity: true } })
  if (!executor || executor.activeConnectionEpoch.toString() !== input.connectionEpoch || !executor.pairingTeamId) {
    throw new Error('CHATGPT_PARENT_CONNECTION_UNAVAILABLE')
  }
  const [organization, user] = await Promise.all([
    prisma.organization.findUnique({ where: { id: executor.organizationId }, select: { externalOrgId: true } }),
    prisma.user.findUnique({ where: { id: executor.pairingOwnerUserId }, select: { uoaSub: true } }),
  ])
  if (!organization || !user) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
  const uoaEnabled = input.config.auth.providers.some((provider) => provider.enabled && provider.type === 'uoa')
  if (uoaEnabled || organization.externalOrgId || user.uoaSub) {
    if (!organization.externalOrgId || !user.uoaSub) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
    const localTeamId = TeamIdSchema.safeParse(executor.pairingTeamId)
    const team = await prisma.team.findFirst({ where: { OR: [
      ...(localTeamId.success ? [{ id: localTeamId.data }] : []), { externalTeamId: executor.pairingTeamId },
    ], externalOrgId: organization.externalOrgId, project: { organizationId: executor.organizationId },
    systemManaged: false }, select: { externalTeamId: true } })
    const original = UoaSessionIdentitySchema.safeParse(input.capturedIdentity
      ? input.capturedIdentity.value : executor.pairingUoaIdentity)
    if (!team?.externalTeamId || !original.success || !original.data.assuranceCredentialId
      || original.data.subject !== user.uoaSub || original.data.organizationId !== organization.externalOrgId
      || original.data.teamId !== team.externalTeamId) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
    const live = await readUoaOrganizationRoleContext(organization.externalOrgId, original.data, deps)
    if (!live.teamRoles[team.externalTeamId]) throw new Error('CHATGPT_TEAM_ACCESS_REVOKED')
    return { serverOrigin: input.serverOrigin,
      identityIssuer: (process.env.UOA_BASE_URL ?? 'https://authentication.unlikeotherai.com').replace(/\/$/u, ''),
      organizationId: executor.organizationId, teamId: executor.pairingTeamId,
      ownerUserId: executor.pairingOwnerUserId, ownerSubject: user.uoaSub }
  }
  // UOA-bound people/teams cannot be relabelled as locally authoritative when
  // the operator temporarily disables the provider or org mapping is missing.
  const localTeamId = TeamIdSchema.safeParse(executor.pairingTeamId)
  const team = await prisma.team.findFirst({ where: { OR: [
    ...(localTeamId.success ? [{ id: localTeamId.data }] : []), { externalTeamId: executor.pairingTeamId },
  ] }, select: { externalOrgId: true, externalTeamId: true } })
  if (!team || team.externalOrgId || team.externalTeamId) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
  // Only a genuinely unbound install owns local membership.
  const membership = await prisma.teamMember.findFirst({ where: { teamId: executor.pairingTeamId,
    userId: executor.pairingOwnerUserId, user: { organizationMembers: { some: {
      organizationId: executor.organizationId, deactivatedAt: null,
    } } } }, select: { userId: true } })
  if (!membership) throw new Error('CHATGPT_TEAM_ACCESS_REVOKED')
  return { serverOrigin: input.serverOrigin, identityIssuer: `${input.serverOrigin}/.well-known/nessie-local-identity`,
    organizationId: executor.organizationId, teamId: executor.pairingTeamId,
    ownerUserId: executor.pairingOwnerUserId, ownerSubject: `local:${executor.pairingOwnerUserId}` }
}
