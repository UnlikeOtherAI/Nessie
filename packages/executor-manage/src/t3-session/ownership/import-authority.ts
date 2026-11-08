import { createHash } from 'node:crypto'
import type { ExecutorT3ImportGrant, Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, canonicalExecutorJson, RetainedImportSelectionSchema,
  type AuthorizedActionContext, type RetainedImportSelection } from '@nessie/schemas'
import { ExecutorError, EXECUTOR_ERROR_CODES } from '../../executor-errors.js'
import { executorInSelectedTeamWhere } from '../../executor-team-scope.js'
import { resolveExecutorHumanAccess, canViewExecutor } from '../../executor-access.js'
import { requireRetainedIssuer } from './import-issuer-authority.js'

export type ImportClient = PrismaClient | Prisma.TransactionClient
export const importRefused = (): never => {
  throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED, 'Retained import admission is unavailable.')
}
export const importUnavailable = (): never => {
  throw new ExecutorError(EXECUTOR_ERROR_CODES.RETAINED_IMPORT_UNAVAILABLE, 'Retained import is temporarily unavailable.')
}
export const importDigest = (value: unknown): string =>
  createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')

export async function requireImportHuman(db: ImportClient, actor: AuthorizedActionContext) {
  const identity = actor.actionContext.uoaIdentity
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId || !identity?.assuranceCredentialId) importRefused()
  const decision = await consumeActorHumanAuthority(db, actor)
  if (decision.status === 'unavailable') importUnavailable()
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa' || !decision.recheckBy
    || !Number.isFinite(decision.recheckBy.getTime()) || decision.recheckBy.getTime() <= Date.now()
    || decision.entitlements.userId !== actor.actor.actorId
    || decision.entitlements.organizationId !== actor.tenant.organizationId
    || !decision.entitlements.teamIds.includes(actor.tenant.teamId)) importRefused()
  return { identity, userId: actor.actor.actorId, teamId: actor.tenant.teamId,
    organizationId: actor.tenant.organizationId, recheckBy: decision.recheckBy }
}

export async function prepareImportHuman(admission: HumanAuthorityAdmission, saved: unknown) {
  const parsed = AuthorizedActionContextSchema.safeParse(saved)
  if (!parsed.success) importRefused()
  const prepared = await prepareActorHumanAuthority(admission, parsed.data, { fresh: true })
  if (prepared.decision.status === 'unavailable') importUnavailable()
  if (!prepared.actorContext) importRefused()
  return prepared.actorContext
}

export async function requireImportComputer(db: ImportClient, actor: AuthorizedActionContext, executorId: string) {
  const human = await requireImportHuman(db, actor)
  const executor = await db.executor.findFirst({ where: { id: executorId,
    organizationId: human.organizationId, removedAt: null, status: { notIn: ['revoked', 'pending_pairing'] },
    AND: [await executorInSelectedTeamWhere(db, actor.tenant)] } })
  if (!executor || !canViewExecutor(executor,
    await resolveExecutorHumanAccess(db, human.organizationId, human.userId, executor, actor))) importRefused()
  return { human, executor }
}

export function sameImportRecipient(grant: ExecutorT3ImportGrant,
  human: Awaited<ReturnType<typeof requireImportHuman>>): boolean {
  return grant.userId === human.userId && grant.organizationId === human.organizationId && grant.teamId === human.teamId
    && grant.subject === human.identity.subject && grant.externalOrgId === human.identity.organizationId
    && grant.externalTeamId === human.identity.teamId
}

export async function requireActiveImportGrant(db: ImportClient, actor: AuthorizedActionContext, grantId: string) {
  const grant = await db.executorT3ImportGrant.findUnique({ where: { id: grantId } })
  if (!grant) importRefused()
  const { human, executor } = await requireImportComputer(db, actor, grant.executorId)
  if (!sameImportRecipient(grant, human) || !grant.consumedAt || grant.revokedAt
    || !grant.sourceOwnerGeneration || grant.expiresAt.getTime() <= Date.now()
    || executor.authorizationRevision !== grant.executorRevision) importRefused()
  await requireImportRoot(db, grant)
  await requireRetainedIssuer(db, actor, grant.issuerEnrollmentId, true)
  return { grant, human, executor }
}

/** Read/credential consumption requires the currently admitted capture, not
 * merely an unexpired grant for a newly requested or formerly ready generation.
 * Publication has a distinct capture-admission transition owned by T07.
 */
export async function requireCurrentImportCapture(db: ImportClient, grant: ExecutorT3ImportGrant) {
  const root = await db.executorT3SourceRoot.findFirst({ where: { executorId: grant.executorId,
    environmentId: grant.environmentId, physicalRootKey: grant.physicalRootKey,
    captureGeneration: grant.captureGeneration, availability: 'available',
    environment: { is: { sourceConflict: false } } }, select: { physicalRootKey: true } })
  if (!root) importRefused()
}

/** Root registration is product routing; the native held source is independently rechecked on the executor. */
export async function requireImportRoot(db: ImportClient, target: {
  executorId: string; environmentId: string; physicalRootKey: string; admittedRootKey: string;
}) {
  const root = await db.executorT3SourceRoot.findFirst({ where: { executorId: target.executorId,
    environmentId: target.environmentId, physicalRootKey: target.physicalRootKey,
    aliases: { some: { executorId: target.executorId, admittedRootKey: target.admittedRootKey } },
    environment: { is: { sourceConflict: false } } },
    select: { physicalRootKey: true, availability: true, captureGeneration: true } })
  if (!root) importRefused()
  if (root.availability !== 'available') importUnavailable()
}

export function importSelectionContains(selection: RetainedImportSelection, threadId: string): boolean {
  return selection.kind === 'whole_source' || selection.threadIds.includes(threadId)
}
export const grantSelection = (grant: ExecutorT3ImportGrant) => RetainedImportSelectionSchema.parse(grant.selection)
export const retainedImportSelectionKey = (grant: ExecutorT3ImportGrant,
  selection = grantSelection(grant)): string => importDigest({ basis: 'prospective-import-grant',
  grantId: grant.id, generation: grant.generation, selection })

/** Prospective grant is this person's explicit per-thread read entitlement. It
 * never lends another person's share, authorizes native aliases, or changes the
 * ordinary session grant predicate. Publication must retain this grant relation.
 */
export async function selectEntitledRetainedImportThreads(db: ImportClient, actor: AuthorizedActionContext,
  grantId: string, threadIds: readonly string[]): Promise<readonly string[]> {
  const { grant } = await requireActiveImportGrant(db, actor, grantId)
  if (threadIds.length > 5000 || new Set(threadIds).size !== threadIds.length) importRefused()
  const selection = grantSelection(grant)
  if (threadIds.some(id => !id || !importSelectionContains(selection, id))) importRefused()
  // Preserve the caller's original catalog order; never sort IDs to infer source order.
  return Object.freeze([...threadIds])
}
