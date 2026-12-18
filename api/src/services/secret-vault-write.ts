import { captureApiFault } from '../lib/api-faults.js'
/** Canonical metadata authorization shared by Secrets and agent-card capture. */
import crypto from 'node:crypto'
import { projectInTeamWhere } from '@nessie/db'
import { findSecretLockAbove } from '@nessie/schemas'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import type { InfisicalSecretNamespace } from './infisical-vault.js'
import { infisicalSecretVault, type SecretVault } from './secret-vault.js'
import {
  readSecretVaultAuthority, SecretVaultAuthorityError, type SecretVaultAuthority, type VaultAuthorityDb,
} from './secret-vault-authority/context.js'

export const SecretScopeSchema = z.enum(['personal', 'team', 'project', 'organization'])
export type SecretScope = z.infer<typeof SecretScopeSchema>
/** A secret's name: an environment-variable-style key. */
export const SECRET_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/
export const vaultSecretName = (reference: string): string => `NESSIE_${reference.slice(4).toUpperCase()}`

export class SecretVaultAdmissionError extends Error {
  constructor(readonly status: 403 | 409, readonly code: string, message: string) { super(message) }
}

type ScopedInput = { authority: SecretVaultAuthority; prisma: VaultAuthorityDb }

type Standing = Awaited<ReturnType<typeof readSecretVaultAuthority>>

/**
 * The projects whose secrets this person manages, as one predicate that the
 * single check and the list's `viewerMayManage` both read
 * (docs/secret-management-spec.md → "Scope"). Inside the admitted team, a
 * live (not deleted) project, archived or not:
 *
 * - every project, for the organisation's owners and admins;
 * - a **protected** project (read in full only by its members), for its
 *   members — the parents' project behind a family's Safe is one.
 *
 * A member of a public project gets no standing from membership; an explicit
 * `manage` grant still works. Visibility is read at the time of the request,
 * so a project made public takes its members' standing with it at once.
 */
const projectSecretManagerWhere = (standing: Standing): Prisma.ProjectWhereInput => ({
  organizationId: standing.organizationId, deletedAt: null,
  AND: [projectInTeamWhere(standing.teamId, standing.actorId)],
  ...(standing.isOrganizationAdmin ? {} : {
    visibility: 'protected', members: { some: { userId: standing.actorId } },
  }),
})

const managesProjectSecrets = async (input: ScopedInput, standing: Standing, projectId: string): Promise<boolean> =>
  Boolean(await input.prisma.project.findFirst({
    where: { id: projectId, ...projectSecretManagerWhere(standing) }, select: { id: true },
  }))

/** Personal UUIDs remain vault locations; stable subjects establish ownership on bound installs. */
export const canManageSecretScope = async (input: ScopedInput & {
  scopeId?: string; scopeType: SecretScope,
}): Promise<{ allowed: boolean; scopeId: string; ownerUoaSubject: string | null }> => {
  const standing = await readSecretVaultAuthority(input.prisma, input.authority)
  const { actorId, organizationId, teamId, isOrganizationAdmin, subject } = standing
  if (input.scopeType === 'personal') return { allowed: !input.scopeId || input.scopeId === actorId,
    scopeId: actorId, ownerUoaSubject: subject }
  if (input.scopeType === 'organization') return {
    allowed: isOrganizationAdmin && (!input.scopeId || input.scopeId === organizationId),
    scopeId: organizationId, ownerUoaSubject: null,
  }
  const scopeId = input.scopeId ?? ''
  if (input.scopeType === 'team') return { allowed: isOrganizationAdmin && scopeId === teamId, scopeId,
    ownerUoaSubject: null }
  return { allowed: await managesProjectSecrets(input, standing, scopeId), scopeId, ownerUoaSubject: null }
}

/** The selected team is the boundary, including for administrators and explicit grants. */
export const secretInTeamWhere = async (input: ScopedInput): Promise<Prisma.SecretWhereInput> => {
  const { actorId, organizationId, teamId } = await readSecretVaultAuthority(input.prisma, input.authority)
  const projects = await input.prisma.project.findMany({ where: {
    organizationId, deletedAt: null, AND: [projectInTeamWhere(teamId, actorId)],
  }, select: { id: true } })
  return { organizationId, OR: [
    { scopeType: 'organization', scopeId: organizationId },
    { scopeType: 'personal' },
    { scopeType: 'team', scopeId: teamId },
    { scopeType: 'project', scopeId: { in: projects.map(project => project.id) } },
  ] }
}

/** ProjectMember is product access, read only inside an already admitted exact team. */
const projectScopesForActor = async (input: ScopedInput): Promise<string[]> => {
  const { organizationId, teamId, actorId, isOrganizationAdmin } =
    await readSecretVaultAuthority(input.prisma, input.authority)
  const projects = await input.prisma.project.findMany({ where: {
    organizationId, deletedAt: null, AND: [projectInTeamWhere(teamId, actorId)],
    ...(!isOrganizationAdmin ? { members: { some: { userId: actorId } } } : {}),
  }, select: { id: true } })
  return projects.map(project => project.id)
}

const userGrantWhere = (
  standing: Awaited<ReturnType<typeof readSecretVaultAuthority>>,
): Prisma.SecretGrantWhereInput => ({
  principalType: 'user', principalId: standing.actorId,
  principalUoaSubject: standing.subject,
  OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
})

export const hasSecretPermission = async (input: ScopedInput & {
  permission: 'manage' | 'delegate'; secretId: string,
}): Promise<boolean> => {
  const standing = await readSecretVaultAuthority(input.prisma, input.authority)
  return Boolean(await input.prisma.secretGrant.findFirst({ where: {
    ...userGrantWhere(standing), secretId: input.secretId, permissions: { has: input.permission },
    secret: { is: await secretInTeamWhere(input) },
  }, select: { id: true } }))
}

export const canManageSecret = async (input: ScopedInput & {
  secret: { id: string; scopeType: SecretScope; scopeId: string; ownerUoaSubject: string | null }
  permission: 'manage' | 'delegate'
}): Promise<boolean> => {
  const standing = await readSecretVaultAuthority(input.prisma, input.authority)
  // A detached Secret object cannot establish its current team or owner.
  const secret = await input.prisma.secret.findFirst({ where: {
    id: input.secret.id, AND: [await secretInTeamWhere(input)],
  } })
  if (!secret || secret.scopeType !== input.secret.scopeType || secret.scopeId !== input.secret.scopeId
    || secret.ownerUoaSubject !== input.secret.ownerUoaSubject) return false
  if (secret.scopeType === 'personal') {
    const owns = secret.scopeId === standing.actorId && secret.ownerUoaSubject === standing.subject
    return owns || hasSecretPermission({ ...input, secretId: secret.id })
  }
  if (standing.isOrganizationAdmin) return true
  // A protected project's members manage its secrets; issuing grants stays the admins' and explicit delegates'.
  if (secret.scopeType === 'project' && input.permission === 'manage'
    && await managesProjectSecrets(input, standing, secret.scopeId)) return true
  return hasSecretPermission({ ...input, secretId: secret.id })
}

/** Metadata only. Personal use/reveal grants confer no listing or management permission. */
export const secretsVisibleToActor = async (input: ScopedInput) => {
  const standing = await readSecretVaultAuthority(input.prisma, input.authority)
  const personalVisibility: Prisma.SecretWhereInput[] = [
    { scopeType: 'personal', scopeId: standing.actorId, ownerUoaSubject: standing.subject },
    { scopeType: 'personal', grants: { some: { ...userGrantWhere(standing),
      permissions: { hasSome: ['manage', 'delegate'] } } } },
  ]
  const projects = standing.isOrganizationAdmin ? [] : await projectScopesForActor(input)
  return input.prisma.secret.findMany({ where: {
    AND: [await secretInTeamWhere(input)],
    OR: standing.isOrganizationAdmin ? [{ scopeType: { not: 'personal' } }, ...personalVisibility] : [
      { scopeType: 'organization', scopeId: standing.organizationId }, ...personalVisibility,
      { scopeType: 'team', scopeId: standing.teamId },
      { scopeType: 'project', scopeId: { in: projects } },
      { scopeType: { not: 'personal' }, grants: { some: userGrantWhere(standing) } },
    ],
  }, orderBy: { createdAt: 'desc' } })
}

/**
 * `canManageSecret` for a whole list at once, for the `viewerMayManage` flag
 * the list carries: the same standings (owner or `manage` grant for a personal
 * secret; an organisation owner or admin; a member of a protected project for
 * its secrets, through the same `projectSecretManagerWhere`; otherwise a
 * `manage` grant), read in two queries instead of several per row.
 * `secret-login-fields-db.test.ts` holds the two equal.
 */
export const secretIdsManagedByActor = async (
  input: ScopedInput, secrets: ReadonlyArray<{ id: string; scopeType: SecretScope; scopeId: string;
    ownerUoaSubject: string | null }>,
): Promise<Set<string>> => {
  if (secrets.length === 0) return new Set()
  const standing = await readSecretVaultAuthority(input.prisma, input.authority)
  const [managedProjects, grants] = await Promise.all([
    standing.isOrganizationAdmin ? [] : input.prisma.project.findMany({
      where: projectSecretManagerWhere(standing), select: { id: true },
    }),
    input.prisma.secretGrant.findMany({ where: { ...userGrantWhere(standing), permissions: { has: 'manage' },
      secretId: { in: secrets.map((secret) => secret.id) } }, select: { secretId: true } }),
  ])
  const projects = new Set(managedProjects.map((project) => project.id))
  const granted = new Set(grants.map((grant) => grant.secretId))
  return new Set(secrets.filter((secret) => {
    if (secret.scopeType === 'personal') {
      return (secret.scopeId === standing.actorId && secret.ownerUoaSubject === standing.subject)
        || granted.has(secret.id)
    }
    return standing.isOrganizationAdmin || (secret.scopeType === 'project' && projects.has(secret.scopeId))
      || granted.has(secret.id)
  }).map((secret) => secret.id))
}

/** Walk the target's selected-team ancestry. A sibling project's lock cannot govern a project write. */
export const findLockAboveScope = async (input: ScopedInput & {
  name: string; scopeType: SecretScope; scopeId: string,
}): Promise<{ reference: string; scopeType: SecretScope } | null> => {
  const { organizationId, teamId } = await readSecretVaultAuthority(input.prisma, input.authority)
  if (input.scopeType === 'organization') return null
  const projectIds = input.scopeType === 'personal' ? await projectScopesForActor(input) : []
  const candidates: Prisma.SecretWhereInput[] = [{ scopeType: 'organization', scopeId: organizationId }]
  if (input.scopeType !== 'team') candidates.push({ scopeType: 'team', scopeId: teamId })
  if (projectIds.length) candidates.push({ scopeType: 'project', scopeId: { in: projectIds } })
  const rows = await input.prisma.secret.findMany({ select: {
    locked: true, name: true, reference: true, scopeId: true, scopeType: true,
  }, where: { organizationId, name: input.name, locked: true, status: 'active', OR: candidates } })
  const lock = findSecretLockAbove({ name: input.name, scopeType: input.scopeType },
    rows.map(row => ({ ...row, status: 'active' as const })))
  return lock ? { reference: lock.reference, scopeType: lock.scopeType } : null
}

/** Both human capture doors perform this check before vault I/O and again before metadata commit. */
export const admitSecretCreation = async (input: ScopedInput & {
  name: string; scopeId?: string; scopeType: SecretScope,
}) => {
  const scope = await canManageSecretScope(input)
  if (!scope.allowed) throw new SecretVaultAdmissionError(403, 'SECRET_SCOPE_DENIED',
    'You cannot manage secrets in this scope.')
  const lock = await findLockAboveScope({ ...input, scopeId: scope.scopeId })
  if (lock) throw new SecretVaultAdmissionError(409, 'SECRET_LOCKED_ABOVE',
    `"${input.name}" is locked at the ${lock.scopeType} level and cannot be overridden here.`)
  return scope
}

/** A refreshed admission cannot retarget material already written under the initial namespace. */
export const assertSameSecretCreationScope = (
  original: { scopeId: string; ownerUoaSubject: string | null },
  current: { scopeId: string; ownerUoaSubject: string | null },
): void => {
  if (original.scopeId !== current.scopeId || original.ownerUoaSubject !== current.ownerUoaSubject) {
    throw new SecretVaultAuthorityError()
  }
}

/** All creates, including an upper-level lock, serialize the final decision for this name. */
export const lockSecretCreation = async (
  prisma: Prisma.TransactionClient, authority: SecretVaultAuthority, name: string,
): Promise<void> => {
  const { organizationId } = await readSecretVaultAuthority(prisma, authority)
  // The lock returns void; expose a scalar column for Prisma without changing the held lock.
  await prisma.$queryRaw(Prisma.sql`SELECT 1 AS acquired FROM pg_advisory_xact_lock(
    hashtextextended(${`nessie:secret-name:${organizationId}:${name}`}, 0))`)
}

export type VaultSecretWrite = {
  reference: string
  vaultReference: string
  /** Remove the vault material when its metadata row could not be written. */
  rollback: () => Promise<void>
}

/**
 * Put a value in the vault and hand back the references its metadata row
 * needs. The caller writes that row and calls `rollback` if it cannot.
 * Throws `InfisicalVaultError` when no vault is configured or reachable.
 */
export const putSecretInVault = async (input: {
  description?: string
  namespace: InfisicalSecretNamespace
  value: string
  vault?: SecretVault
}): Promise<VaultSecretWrite> => {
  const reference = `sec_${crypto.randomBytes(16).toString('hex')}`
  const vault = input.vault ?? infisicalSecretVault()
  const vaultReference = await vault.put({
    ...(input.description === undefined ? {} : { description: input.description }),
    name: vaultSecretName(reference),
    namespace: input.namespace,
    value: input.value,
  })
  return {
    reference,
    vaultReference,
    rollback: async () => {
      await vault
        .remove({ name: vaultSecretName(reference), namespace: input.namespace })
        .catch((error: unknown) => captureApiFault(error, 'vault', 'vault_rollback_failed'))
    },
  }
}
