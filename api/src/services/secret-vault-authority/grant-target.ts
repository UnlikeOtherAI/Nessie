import { Prisma } from '@prisma/client'
import { agentInTeamWhere, projectInTeamWhere } from '@nessie/db'
import { actorHumanAssuranceResolver, ensureUoaPrincipalReference } from '@nessie/runtime'
import {
  listTeamMembers, withUoaRosterSubjectAssertion, UoaRosterIdentityError, UoaRosterRejectedError,
  type UoaRosterDeps,
} from '@nessie/team-admin'
import {
  readSecretVaultAuthority, SecretVaultAuthorityError,
  type SecretVaultAuthority, type VaultAuthorityDb,
} from './context.js'

type PrincipalType = 'user' | 'agent' | 'team' | 'project' | 'organization'
type Principal = { principalId: string; principalType: PrincipalType; principalUoaSubject: string | null }

class GrantTarget {
  readonly #deadline = Date.now() + 30_000
  constructor(readonly authority: SecretVaultAuthority, readonly principal: Principal) {
    Object.freeze(principal)
    Object.freeze(this)
  }
  isCurrent(authority: SecretVaultAuthority): boolean {
    return this.authority === authority && this.#deadline > Date.now()
  }
}
export type PreparedSecretGrantTarget = GrantTarget

/** UUIDs are product references, never proof of a person's current team membership. */
export const prepareSecretGrantTarget = async (input: {
  authority: SecretVaultAuthority; prisma: VaultAuthorityDb; principalId?: string;
  principalType: PrincipalType; principalUoaSubject?: string; rosterDeps?: UoaRosterDeps,
}): Promise<PreparedSecretGrantTarget | null> => {
  const { prisma, authority, principalType } = input
  const standing = await readSecretVaultAuthority(prisma, authority)
  let principalId = input.principalId
  let principalUoaSubject: string | null = null
  if (principalType === 'user' && standing.subject !== null) {
    const anchor = principalId ? await prisma.user.findUnique({ where: { id: principalId },
      select: { id: true, uoaSub: true } }) : null
    const subject = input.principalUoaSubject ?? anchor?.uoaSub
    if (!subject?.trim() || subject !== subject.trim()
      || (principalId && (!anchor || anchor.uoaSub !== subject))) return null
    const identity = authority.actor.actionContext.uoaIdentity!
    const team = { externalOrgId: identity.organizationId, externalTeamId: identity.teamId }
    try {
      const proof = await withUoaRosterSubjectAssertion(team, identity, {
        ...input.rosterDeps, assuranceResolver: actorHumanAssuranceResolver(authority.actor),
      })
      const page = await listTeamMembers(team, { status: 'ACTIVE', subjectIds: [subject], limit: 100 }, proof)
      if (page.meta.hasMore || page.items.length > 1) throw new SecretVaultAuthorityError(503)
      const target = page.items[0]
      if (!target || target.uoaSub !== subject || target.status !== 'ACTIVE'
        || !['owner', 'admin', 'member'].includes(target.orgRole ?? '')
        || !['owner', 'admin', 'member'].includes(target.teamRole ?? '')) return null
    } catch (error) {
      if (error instanceof SecretVaultAuthorityError) throw error
      throw new SecretVaultAuthorityError(error instanceof UoaRosterIdentityError
        || error instanceof UoaRosterRejectedError ? 403 : 503)
    }
    await readSecretVaultAuthority(prisma, authority)
    // This creates only an existing-schema subject anchor, after authoritative admission.
    principalId ??= (await ensureUoaPrincipalReference(prisma, subject)).id
    principalUoaSubject = subject
  } else if (input.principalUoaSubject !== undefined) return null
  if (!principalId) return null
  const prepared = new GrantTarget(authority, { principalId, principalType, principalUoaSubject })
  return await consumeSecretGrantTarget(prisma, authority, prepared) ? prepared : null
}

/** Consume under the grant transaction; target subject changes cannot retarget an old UUID grant. */
export const consumeSecretGrantTarget = async (
  prisma: VaultAuthorityDb, authority: SecretVaultAuthority, prepared: PreparedSecretGrantTarget,
): Promise<Principal | null> => {
  if (!(prepared instanceof GrantTarget) || !prepared.isCurrent(authority)) throw new SecretVaultAuthorityError()
  const { actorId, organizationId, teamId, subject } = await readSecretVaultAuthority(prisma, authority)
  const principal = prepared.principal
  const { principalId, principalType } = principal
  if (principalType === 'user') {
    if (subject !== null) {
      const rows = await prisma.$queryRaw<Array<{ id: string; uoaSub: string | null }>>(Prisma.sql`
        SELECT id, uoa_sub AS "uoaSub" FROM users WHERE id = ${principalId}::uuid FOR SHARE
      `)
      return rows[0]?.uoaSub === principal.principalUoaSubject ? principal : null
    }
    const member = await prisma.organizationMember.findFirst({ where: {
      organizationId, userId: principalId, deactivatedAt: null, user: { uoaSub: null },
    }, select: { id: true } })
    return member && await prisma.teamMember.findFirst({ where: { teamId, userId: principalId },
      select: { id: true } }) ? principal : null
  }
  if (principalType === 'organization') return principalId === organizationId ? principal : null
  if (principalType === 'team') return principalId === teamId ? principal : null
  if (principalType === 'agent') return await prisma.agent.findFirst({ where: {
    id: principalId, organizationId, ...agentInTeamWhere(teamId, actorId),
  }, select: { id: true } }) ? principal : null
  return await prisma.project.findFirst({ where: {
    id: principalId, organizationId, deletedAt: null, AND: [projectInTeamWhere(teamId, actorId)],
  }, select: { id: true } }) ? principal : null
}
