import type { AuthorizedActionContext } from '@nessie/schemas'
import { captureHumanAuthorityReference, matchesCapturedHumanAuthority } from '@nessie/runtime'
import { retainedImportSessionAccessWhere } from '../ownership/import-session-access.js'
import { executorInSelectedTeamWhere } from '../../executor-team-scope.js'
import { lockExecutorMutation } from '../../executor-access-mutations.js'
import {
  t3EnvironmentAvailability, t3EnvironmentOwnerWhere, t3EnvironmentSelect,
} from '../environments/directory.js'
import { t3EnvironmentEndpoint } from '../environments/public-url.js'
import { requireT3EnvironmentHuman, type T3EnvironmentDb } from './human.js'
import { T3EnvironmentError, t3EnvironmentNotFound } from './errors.js'
import { requireT3EnvironmentSourceGrant } from './source-grant.js'

export type T3EnvironmentScope = { kind: 'environment' } | { kind: 'thread'; threadId: string }
export type T3EnvironmentAdmissionInput = {
  routeKey: string
  expectedEnvironmentId: string
  purpose: 'bootstrap' | 'read' | 'command'
  scope: T3EnvironmentScope
}
const admissionSeal = Symbol('nessie.t3-environment-admission')
type AdmissionSeal = { human: ReturnType<typeof captureHumanAuthorityReference>; binding: string }

/** A short-lived, process-local policy result. It is neither a token nor runtime/source custody. */
export type T3EnvironmentAdmission = Readonly<{
  executorId: string; environmentId: string; routeKey: string
  organizationId: string; teamId: string; userId: string
  purpose: T3EnvironmentAdmissionInput['purpose']; scope: Readonly<T3EnvironmentScope>
  authorizationRevision: number; connectionEpoch: string
  sourceBinding: string
  sourceGrant: Readonly<{ grantId: string; generation: string; selectionKey: string
    physicalRootKey: string; captureGeneration: string; expiresAt: string }>
  endpoint: Readonly<ReturnType<typeof t3EnvironmentEndpoint>>
  availability: ReturnType<typeof t3EnvironmentAvailability>
  expiresAt: string
  [admissionSeal]: AdmissionSeal
}>

/**
 * Authorize product access using current canonical UOA and executor grants.
 * The broker must separately establish source continuity, runtime custody,
 * operation/target grants, command receipts and current transport readiness.
 * Call before effect locks: bootstrap/command preparation asks UOA freshly.
 */
export const admitT3EnvironmentScope = async (
  prisma: T3EnvironmentDb, actor: AuthorizedActionContext, publicOrigin: string,
  input: T3EnvironmentAdmissionInput, now = new Date(),
): Promise<T3EnvironmentAdmission> => {
  const human = await requireT3EnvironmentHuman(prisma, actor, input.purpose !== 'read')
  return '$transaction' in prisma
    ? prisma.$transaction(tx => consumeT3EnvironmentScope(tx, human, publicOrigin, input, now))
    : consumeT3EnvironmentScope(prisma, human, publicOrigin, input, now)
}

/** Internal under-lock half. The supplied actor must already carry canonical current human admission. */
export const consumeT3EnvironmentScope = async (
  prisma: T3EnvironmentDb, actor: AuthorizedActionContext, publicOrigin: string,
  input: T3EnvironmentAdmissionInput, now = new Date(),
): Promise<T3EnvironmentAdmission> => {
  const human = await requireT3EnvironmentHuman(prisma, actor)
  if (!input.expectedEnvironmentId || !input.routeKey
    || (input.scope.kind === 'thread' && !input.scope.threadId)) return t3EnvironmentNotFound()
  const route = await prisma.executorT3Environment.findUnique({ where: { routeKey: input.routeKey },
    select: { executorId: true } })
  if (!route) return t3EnvironmentNotFound()
  await lockExecutorMutation(prisma, route.executorId)
  const ownerOnly = input.purpose === 'command'
  const executorWhere = ownerOnly ? await t3EnvironmentOwnerWhere(prisma, human) : {
    organizationId: human.tenant.organizationId, removedAt: null, status: { not: 'revoked' as const },
    AND: [await executorInSelectedTeamWhere(prisma, human.tenant)],
  }
  const thread = input.scope.kind === 'thread' ? input.scope.threadId : null
  const row = await prisma.executorT3Environment.findFirst({
    where: { routeKey: input.routeKey, executor: executorWhere,
      ...(thread === null ? {} : { sources: { some: { threadId: thread } } }),
    }, select: t3EnvironmentSelect,
  })
  if (!row) return t3EnvironmentNotFound()
  if (row.environmentId !== input.expectedEnvironmentId) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SOURCE_MISMATCH')
  }
  if (row.sourceConflict || row.roots.length > 1) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SOURCE_CONFLICT')
  }
  const grant = await requireT3EnvironmentSourceGrant(prisma, human, {
    executorId: row.executorId, environmentId: row.environmentId, scope: input.scope,
  })
  if (thread !== null && !await prisma.executorT3SessionSource.findFirst({ where: {
    executorId: row.executorId, environmentId: row.environmentId, threadId: thread,
    physicalRootKey: grant.physicalRootKey, captureGeneration: grant.captureGeneration,
    session: await retainedImportSessionAccessWhere(prisma, human, grant.grantId),
  }, select: { threadId: true } })) return t3EnvironmentNotFound()
  await requireT3EnvironmentHuman(prisma, human)
  now = new Date(Math.max(now.getTime(), Date.now()))
  if (grant.expiresAt <= now) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  const result = {
    executorId: row.executorId, environmentId: row.environmentId, routeKey: row.routeKey,
    organizationId: human.tenant.organizationId, teamId: human.tenant.teamId!, userId: human.actor.actorId,
    purpose: input.purpose, scope: Object.freeze({ ...input.scope }),
    authorizationRevision: row.executor.authorizationRevision,
    connectionEpoch: row.executor.activeConnectionEpoch.toString(),
    sourceGrant: Object.freeze({ grantId: grant.grantId, generation: grant.generation,
      selectionKey: grant.selectionKey, physicalRootKey: grant.physicalRootKey,
      captureGeneration: grant.captureGeneration, expiresAt: grant.expiresAt.toISOString() }),
    sourceBinding: JSON.stringify({ grantId: grant.grantId, generation: grant.generation,
      selectionKey: grant.selectionKey, physicalRootKey: grant.physicalRootKey,
      captureGeneration: grant.captureGeneration,
      roots: row.roots.map(root => [root.physicalRootKey, root.captureGeneration,
        root.availability, root.catalogCompleteGeneration, root.legacyHydratedGeneration]) }),
    endpoint: Object.freeze(t3EnvironmentEndpoint(publicOrigin, row.routeKey)),
    availability: t3EnvironmentAvailability(row, now),
    expiresAt: new Date(Math.min(now.getTime() + 30_000, grant.expiresAt.getTime())).toISOString(),
  }
  return Object.freeze({ ...result, [admissionSeal]: Object.freeze({
    human: captureHumanAuthorityReference(human), binding: JSON.stringify(result),
  }) })
}

/** Every page, stream renewal and delivery must repeat admission; a snapshot grants no ongoing access. */
export const renewT3EnvironmentAdmission = async (
  prisma: T3EnvironmentDb, actor: AuthorizedActionContext, publicOrigin: string,
  previous: T3EnvironmentAdmission, now = new Date(),
): Promise<T3EnvironmentAdmission> => {
  const seal = previous[admissionSeal]
  if (!seal || JSON.stringify(previous) !== seal.binding || Date.parse(previous.expiresAt) <= now.getTime()
    || !matchesCapturedHumanAuthority(seal.human, actor)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  const current = await admitT3EnvironmentScope(prisma, actor, publicOrigin, {
    routeKey: previous.routeKey, expectedEnvironmentId: previous.environmentId,
    purpose: previous.purpose, scope: previous.scope,
  }, now)
  if (current.executorId !== previous.executorId || current.authorizationRevision !== previous.authorizationRevision
    || current.connectionEpoch !== previous.connectionEpoch
    || current.sourceBinding !== previous.sourceBinding
    || current.endpoint.httpBaseUrl !== previous.endpoint.httpBaseUrl) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  return current
}

/** Admission is usable by callers for status, but never implies a runnable transport. */
export const requireT3EnvironmentTransport = (admission: T3EnvironmentAdmission): never => {
  switch (admission.availability) {
    case 'offline': throw new T3EnvironmentError('T3_ENVIRONMENT_OFFLINE')
    case 'source_conflict': throw new T3EnvironmentError('T3_ENVIRONMENT_SOURCE_CONFLICT')
    case 'source_unavailable': throw new T3EnvironmentError('T3_ENVIRONMENT_SOURCE_UNAVAILABLE')
    case 'capture_incomplete': throw new T3EnvironmentError('T3_ENVIRONMENT_CAPTURE_INCOMPLETE')
    case 'transport_unbound': throw new T3EnvironmentError('T3_ENVIRONMENT_TRANSPORT_UNBOUND')
  }
}
