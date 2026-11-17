import type { PrismaClient, Prisma, Executor, Team } from '@prisma/client'
import { TeamIdSchema, UoaSessionIdentitySchema, type PersonalInferencePrincipal } from '@nessie/schemas'
import { canonicalExecutorJson } from '@nessie/schemas'
import type { HumanAuthorityAdmission, HumanAuthorityReceipt, HumanAuthorityScope } from '@nessie/runtime'
import type { NessieConfig } from '@nessie/config'
export type ExecutorOwnerAuthorityDeps = { humanAuthority?: HumanAuthorityAdmission }
type Database = PrismaClient | Prisma.TransactionClient
export type ExecutorOwnerPrincipalInput = { executorId: string; connectionEpoch: string;
  serverOrigin: string; config: NessieConfig;
  capturedIdentity?: { value: unknown } }
declare const preparedBrand: unique symbol
export type PreparedExecutorOwnerPrincipal = { readonly [preparedBrand]: true }
type PrincipalSource = { principal: PersonalInferencePrincipal; scope?: HumanAuthorityScope; binding: string }
export type ExecutorOwnerReadFacts = {
  executor: Executor | null
  organization: { externalOrgId: string | null } | null
  user: { uoaSub: string | null; tokenVersion: number } | null
  team: Team | null
  localTeamMember: boolean
}
const preparedSources = new WeakMap<PreparedExecutorOwnerPrincipal, { source: PrincipalSource;
  admission?: HumanAuthorityAdmission; receipt?: HumanAuthorityReceipt }>()

/**
 * No email/profile or persisted UOA membership is an authority for this projection.
 * `pairingTeamId` holds a local or a UOA team id; the principal always names the
 * local `Team.id`, which is what agents, runs and the selected team carry.
 */
const loadExecutorOwnerPrincipal = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: ExecutorOwnerPrincipalInput,
  facts?: ExecutorOwnerReadFacts,
): Promise<PrincipalSource> => {
  const executor = facts ? facts.executor : await prisma.executor.findFirst({
    where: { id: input.executorId, status: 'online', removedAt: null },
    select: { activeConnectionEpoch: true, organizationId: true, pairingOwnerUserId: true,
      pairingTeamId: true, pairingUoaIdentity: true, machinePublicKey: true } })
  if (!executor || executor.activeConnectionEpoch.toString() !== input.connectionEpoch || !executor.pairingTeamId) {
    throw new Error('CHATGPT_PARENT_CONNECTION_UNAVAILABLE')
  }
  if (facts && (facts.executor?.id !== input.executorId || facts.executor.status !== 'online'
    || facts.executor.removedAt)) throw new Error('CHATGPT_PARENT_CONNECTION_UNAVAILABLE')
  const [organization, user] = facts ? [facts.organization, facts.user] : await Promise.all([
    prisma.organization.findUnique({ where: { id: executor.organizationId }, select: { externalOrgId: true } }),
    prisma.user.findUnique({ where: { id: executor.pairingOwnerUserId }, select: { uoaSub: true,
      tokenVersion: true } }),
  ])
  if (!organization || !user) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
  const uoaEnabled = input.config.auth.providers.some((provider) => provider.enabled && provider.type === 'uoa')
  if (uoaEnabled || organization.externalOrgId || user.uoaSub) {
    if (!organization.externalOrgId || !user.uoaSub) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
    const localTeamId = TeamIdSchema.safeParse(executor.pairingTeamId)
    const team = facts ? facts.team : await prisma.team.findFirst({ where: { OR: [
      ...(localTeamId.success ? [{ id: localTeamId.data }] : []), { externalTeamId: executor.pairingTeamId },
    ], externalOrgId: organization.externalOrgId, project: { organizationId: executor.organizationId },
    systemManaged: false }, select: { id: true, externalTeamId: true } })
    const original = UoaSessionIdentitySchema.safeParse(input.capturedIdentity
      ? input.capturedIdentity.value : executor.pairingUoaIdentity)
    if (!team?.externalTeamId || facts && (facts.team?.systemManaged
      || facts.team?.externalOrgId !== organization.externalOrgId
      || team.id !== executor.pairingTeamId && team.externalTeamId !== executor.pairingTeamId)
      || !original.success || !original.data.assuranceCredentialId
      || original.data.subject !== user.uoaSub || original.data.organizationId !== organization.externalOrgId
      || original.data.teamId !== team.externalTeamId) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
    return { scope: { organizationId: executor.organizationId, teamId: team.id, userId: executor.pairingOwnerUserId,
      uoaIdentity: original.data }, binding: canonicalExecutorJson({ executorId: input.executorId,
      epoch: executor.activeConnectionEpoch.toString(), owner: executor.pairingOwnerUserId,
        team: executor.pairingTeamId,
      key: executor.machinePublicKey, userEpoch: user.tokenVersion, identity: original.data }),
        principal: { serverOrigin: input.serverOrigin,
      identityIssuer: (process.env.UOA_BASE_URL ?? 'https://authentication.unlikeotherai.com').replace(/\/$/u, ''),
      organizationId: executor.organizationId, teamId: team.id,
      ownerUserId: executor.pairingOwnerUserId, ownerSubject: user.uoaSub } }
  }
  // UOA-bound people/teams cannot be relabelled as locally authoritative when
  // the operator temporarily disables the provider or org mapping is missing.
  const localTeamId = TeamIdSchema.safeParse(executor.pairingTeamId)
  const team = facts ? facts.team : await prisma.team.findFirst({ where: { OR: [
    ...(localTeamId.success ? [{ id: localTeamId.data }] : []), { externalTeamId: executor.pairingTeamId },
  ] }, select: { id: true, externalOrgId: true, externalTeamId: true } })
  if (!team || team.externalOrgId || team.externalTeamId
    || facts && team.id !== executor.pairingTeamId) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
  // Only a genuinely unbound install owns local membership.
  const membership = facts ? facts.localTeamMember : await prisma.teamMember.findFirst({ where: { teamId: team.id,
    userId: executor.pairingOwnerUserId, user: { organizationMembers: { some: {
      organizationId: executor.organizationId, deactivatedAt: null,
    } } } }, select: { userId: true } })
  if (!membership) throw new Error('CHATGPT_TEAM_ACCESS_REVOKED')
  return { binding: canonicalExecutorJson({ executorId: input.executorId,
    epoch: executor.activeConnectionEpoch.toString(),
    owner: executor.pairingOwnerUserId, team: executor.pairingTeamId, key: executor.machinePublicKey,
      userEpoch: user.tokenVersion }),
    principal: { serverOrigin: input.serverOrigin, identityIssuer: `${input.serverOrigin}/.well-known/nessie-local-identity`,
    organizationId: executor.organizationId, teamId: team.id,
    ownerUserId: executor.pairingOwnerUserId, ownerSubject: `local:${executor.pairingOwnerUserId}` } }
}

/** The same source checks for a read-only page; no preparation token or mutation grant is returned. */
export const projectExecutorOwnerReadSource = (input: ExecutorOwnerPrincipalInput, facts: ExecutorOwnerReadFacts) =>
  loadExecutorOwnerPrincipal(undefined as never, input, facts)

/** Remote authority is prepared only on a full client, before mutation locks. */
export const prepareExecutorOwnerPrincipal = async (prisma: PrismaClient, input: ExecutorOwnerPrincipalInput,
  deps: ExecutorOwnerAuthorityDeps = {}): Promise<PreparedExecutorOwnerPrincipal> => {
  if (!('$transaction' in prisma)) throw new Error('CHATGPT_AUTHORITY_PREPARATION_REQUIRED')
  const source = await loadExecutorOwnerPrincipal(prisma, input)
  let receipt: HumanAuthorityReceipt | undefined
  if (source.scope) {
    if (!deps.humanAuthority) throw new Error('CHATGPT_AUTHORITY_UNAVAILABLE')
    const prepared = await deps.humanAuthority.prepare(source.scope)
    if (prepared.decision.status !== 'allowed' || !prepared.receipt) {
      throw new Error(prepared.decision.status === 'unavailable' ? 'CHATGPT_AUTHORITY_UNAVAILABLE' : 'CHATGPT_TEAM_ACCESS_REVOKED')
    }
    receipt = prepared.receipt
  }
  const value = Object.freeze(Object.create(null)) as PreparedExecutorOwnerPrincipal
  preparedSources.set(value, { source, admission: deps.humanAuthority, receipt })
  return value
}

/** Recheck the original epoch, key, mapping and custody under the caller's locks; never HTTP. */
export const consumeExecutorOwnerPrincipal = async (db: Database, input: ExecutorOwnerPrincipalInput,
  prepared: PreparedExecutorOwnerPrincipal): Promise<PersonalInferencePrincipal> => {
  const retained = preparedSources.get(prepared)
  if (!retained) throw new Error('CHATGPT_AUTHORITY_PREPARATION_REQUIRED')
  await db.$queryRaw`SELECT id FROM executors WHERE id = ${input.executorId}::uuid FOR SHARE`
  const current = await loadExecutorOwnerPrincipal(db, input)
  if (current.binding !== retained.source.binding
    || canonicalExecutorJson(current.principal) !== canonicalExecutorJson(retained.source.principal)) {
    throw new Error('CHATGPT_AUTHORITY_CHANGED')
  }
  if (current.scope) {
    if (!retained.admission || !retained.receipt) throw new Error('CHATGPT_AUTHORITY_UNAVAILABLE')
    const decision = await retained.admission.consume(db, current.scope, retained.receipt)
    if (decision.status !== 'allowed') throw new Error(decision.status === 'unavailable' || decision.status === 'expired'
      ? 'CHATGPT_AUTHORITY_UNAVAILABLE' : 'CHATGPT_TEAM_ACCESS_REVOKED')
  }
  return current.principal
}

export const resolveExecutorOwnerPrincipal = async (prisma: PrismaClient, input: ExecutorOwnerPrincipalInput,
  deps: ExecutorOwnerAuthorityDeps = {}): Promise<PersonalInferencePrincipal> => {
  const prepared = await prepareExecutorOwnerPrincipal(prisma, input, deps)
  return consumeExecutorOwnerPrincipal(prisma, input, prepared)
}
