import type { AgentAccessCredential, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { resolveScopedSetting } from '@nessie/runtime'
import { AGENT_PAIRING_SETTING_KEY, agentPairingAllowed, type AuthorizedActionContext } from '@nessie/schemas'
import { resolveUoaSignInContext } from '../team-context.js'
import { renewAgentConnectionGrant, type AgentGrantDeps } from './agent-connection-grant.js'
import { replayableUoaIdentity } from './agent-credential.js'
import { admitAgentTeam, agentConnectionTeams, standingTeamIdentity, type AgentConnectionTeam } from './agent-teams.js'
import type { RouteDeps } from '../../routes/types.js'

export class TeamDirectoryError extends Error {
  constructor(readonly retryable: boolean) { super('Team directory unavailable') }
}

async function pairingAllowed(prisma: PrismaClient, userId: string, organizationId: string, teamId?: string) {
  const setting = await resolveScopedSetting(prisma, { organizationId, teamId, userId }, AGENT_PAIRING_SETTING_KEY)
  return agentPairingAllowed(setting.value)
}

async function recordReach(prisma: PrismaClient, credential: AgentAccessCredential, orgIds: string[]) {
  for (const orgId of new Set(orgIds)) {
    if (orgId !== credential.organizationId && !credential.reachedOrgIds.includes(orgId)) {
      await prisma.agentAccessCredential.updateMany({ where: { id: credential.id, revokedAt: null,
        NOT: { reachedOrgIds: { has: orgId } } }, data: { reachedOrgIds: { push: orgId } } })
    }
  }
}

export const standingTeams = async (
  prisma: PrismaClient, credential: AgentAccessCredential, deps: AgentGrantDeps,
  exactLocalTeamId?: string, displayNames = true,
): Promise<AgentConnectionTeam[]> => {
  const identity = replayableUoaIdentity(credential.uoaIdentity)
  if (credential.uoaIdentity && !identity) throw new TeamDirectoryError(false)
  if (identity) {
    if (!identity.assuranceCredentialId) throw new TeamDirectoryError(false)
    const proof = await prisma.uoaAssuranceCredential.findUnique({
      where: { id: identity.assuranceCredentialId },
    })
    if (!proof?.allTeams || proof.revokedAt) throw new TeamDirectoryError(false)
    const result = await renewAgentConnectionGrant(prisma, deps, proof, false, { listTeams: true })
    if (result.status !== 'allowed' || !result.renewal.teams) throw new TeamDirectoryError(result.status !== 'denied')
    const eligible = result.renewal.teams
    const orgs = await prisma.organization.findMany({
      where: { externalOrgId: { in: [...new Set(eligible.map(team => team.organizationId))] } },
      select: { id: true, externalOrgId: true },
    })
    const localTeams = await prisma.team.findMany({
      where: { externalTeamId: { in: eligible.map(team => team.teamId) }, systemManaged: false },
      select: { id: true, externalTeamId: true, externalOrgId: true, project: { select: { deletedAt: true } } },
    })
    const byTeam = new Map(localTeams.map(row => [row.externalTeamId, row]))
    const byOrg = new Map(orgs.map(org => [org.externalOrgId, org.id]))
    const blocked = new Set(orgs.filter(org => credential.blockedOrgIds.includes(org.id)).map(org => org.externalOrgId))
    const reached: string[] = []
    const dynamic: AgentConnectionTeam[] = []
    for (const team of eligible) {
      if (blocked.has(team.organizationId)) continue
      const row = byTeam.get(team.teamId)
      if (row && (row.externalOrgId !== team.organizationId || row.project.deletedAt)) continue
      const organizationId = byOrg.get(team.organizationId)
      if (organizationId) {
        if (!await pairingAllowed(prisma, credential.userId, organizationId, row?.id)) continue
        reached.push(organizationId)
      }
      dynamic.push({ standing: true, name: team.name, teamId: team.teamId, projectId: '',
        home: team.teamId === identity.teamId && team.organizationId === identity.organizationId,
        uoaIdentity: standingTeamIdentity(identity, team.organizationId, team.teamId) })
    }
    await recordReach(prisma, credential, reached)
    const explicit = (await agentConnectionTeams(prisma, credential, displayNames)).filter(team =>
      !team.home && team.uoaIdentity
      && !blocked.has(team.uoaIdentity.organizationId) && !dynamic.some(row => row.teamId === team.publicId))
    return [...dynamic, ...explicit]
  }
  const rows = await prisma.team.findMany({
    where: { ...(exactLocalTeamId ? { id: exactLocalTeamId } : {}),
      externalOrgId: null, externalTeamId: null, systemManaged: false,
      members: { some: { userId: credential.userId } },
      project: { organizationId: { notIn: credential.blockedOrgIds }, deletedAt: null,
        members: { some: { userId: credential.userId } },
        organization: { externalOrgId: null,
          members: { some: { userId: credential.userId, deactivatedAt: null } } } } },
    select: { id: true, projectId: true, name: true, project: { select: { organizationId: true } } }, orderBy: { id: 'asc' },
  })
  const teams: AgentConnectionTeam[] = []
  const reached: string[] = []
  for (const team of rows) {
    const organizationId = team.project.organizationId
    if (!await pairingAllowed(prisma, credential.userId, organizationId, team.id)) continue
    reached.push(organizationId)
    teams.push({ home: team.id === credential.teamId, projectId: team.projectId,
      teamId: team.id, name: team.name ?? team.id })
  }
  await recordReach(prisma, credential, reached)
  return teams
}

/** Materialised URLs need only an exact-target decision. A first visit can resolve a new team from UOA's directory. */
export async function standingPathTeam(prisma: PrismaClient, credential: AgentAccessCredential,
  grant: AgentGrantDeps, id: string) {
  const identity = replayableUoaIdentity(credential.uoaIdentity)
  if (identity) {
    const row = await prisma.team.findFirst({
      where: { externalTeamId: id, systemManaged: false, project: { deletedAt: null } },
      select: { id: true, externalOrgId: true, projectId: true, project: { select: { organizationId: true } } } })
    if (row?.externalOrgId) {
      if (credential.blockedOrgIds.includes(row.project.organizationId)) return []
      const fixed = await prisma.agentAccessCredentialTeam.findUnique({
        where: { credentialId_teamId: { credentialId: credential.id, teamId: row.id } },
      })
      const captured = replayableUoaIdentity(fixed?.uoaIdentity)
      const team = { home: credential.teamId === row.id, name: id, publicId: id, projectId: row.projectId }
      return [...(captured ? [{ ...team, teamId: row.id, uoaIdentity: captured }] : []),
        { ...team, standing: true, teamId: id,
          uoaIdentity: standingTeamIdentity(identity, row.externalOrgId, id) }]
    }
  }
  if (!identity && !z.string().uuid().safeParse(id).success) return []
  return (await standingTeams(prisma, credential, grant, identity ? undefined : id, false))
    .filter(team => (team.publicId ?? team.teamId) === id)
}

/** UOA proves this exact target before an as-yet-unopened team gets a Nessie workspace. */
export const admitStandingTeam = async (deps: RouteDeps, grant: AgentGrantDeps,
  base: AuthorizedActionContext, team: AgentConnectionTeam, touch = true) => {
  const identity = team.uoaIdentity
  let localTeam = team
  if (team.standing && identity?.assuranceCredentialId) {
    const proof = await deps.prisma.uoaAssuranceCredential.findUnique({ where: { id: identity.assuranceCredentialId } })
    if (!proof?.allTeams || proof.revokedAt) return null
    let row = await deps.prisma.team.findFirst({ where: { externalTeamId: identity.teamId,
      externalOrgId: identity.organizationId, systemManaged: false }, select: { id: true, projectId: true } })
    if (!row) {
      const live = await renewAgentConnectionGrant(deps.prisma, grant, proof, false, { target: identity })
      if (live.status === 'unavailable') throw new TeamDirectoryError(true)
      if (live.status !== 'allowed') return null
      const context = await resolveUoaSignInContext(deps.prisma, { email: '', uoaSub: identity.subject,
        team: { activeOrgId: identity.organizationId, activeTeamId: identity.teamId,
          orgRole: live.renewal.organizationRole,
          teamIds: live.renewal.teamIds, teamRoles: live.renewal.teamRoles } })
      if (context?.userId !== base.actor.actorId) return null
      row = { id: context.teamId, projectId: context.projectId }
    }
    localTeam = { ...team, teamId: row.id, projectId: row.projectId }
  }
  const admitted = await admitAgentTeam(deps.prisma, { base, team: localTeam }, deps.authorizeUoa, grant, touch)
  if (!admitted.ok) {
    if (admitted.code === 'UOA_AUTHORIZATION_UNAVAILABLE') throw new TeamDirectoryError(true)
    return null
  }
  const context = admitted.actorContext
  if (context.tenant.organizationId !== base.tenant.organizationId && base.actionContext.agentCredentialId) {
    await deps.prisma.agentAccessCredential.updateMany({ where: { id: base.actionContext.agentCredentialId,
      revokedAt: null, NOT: { reachedOrgIds: { has: context.tenant.organizationId } } },
      data: { reachedOrgIds: { push: context.tenant.organizationId } } })
  }
  return context
}
