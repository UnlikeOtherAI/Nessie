import type { ExecutorT3CredentialFamily, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { consumeT3EnvironmentScope, type T3EnvironmentAdmission } from './admission.js'
import type { T3EnvironmentDb } from './human.js'
import { T3EnvironmentError } from './errors.js'
import { t3EnvironmentEndpoint } from '../environments/public-url.js'

export type T3CredentialServices = { prisma: PrismaClient; humanAuthority: HumanAuthorityAdmission }
export type T3CredentialTarget = { routeKey: string; publicOrigin: string }

export const prepareT3CredentialHuman = async (
  services: T3CredentialServices, family: ExecutorT3CredentialFamily, fresh: boolean,
): Promise<AuthorizedActionContext> => {
  const original = AuthorizedActionContextSchema.safeParse(family.humanAuthority)
  if (!original.success) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_INVALID')
  const prepared = await prepareActorHumanAuthority(services.humanAuthority, original.data, { fresh })
  if (prepared.decision.status === 'unavailable') throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE')
  if (!prepared.actorContext) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  return prepared.actorContext
}

export const consumeT3CredentialAuthority = async (
  prisma: T3EnvironmentDb, actor: AuthorizedActionContext, family: ExecutorT3CredentialFamily,
  target: T3CredentialTarget, purpose: 'read' | 'command', now: Date,
): Promise<T3EnvironmentAdmission> => {
  now = new Date(Math.max(now.getTime(), Date.now()))
  if (family.revokedAt || family.expiresAt <= now
    || (purpose === 'command' && family.access !== 'execute')
    || family.organizationId !== actor.tenant.organizationId || family.teamId !== actor.tenant.teamId
    || family.userId !== actor.actor.actorId
    || family.publicBaseUrl !== t3EnvironmentEndpoint(target.publicOrigin, target.routeKey).httpBaseUrl) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  }
  const admission = await consumeT3EnvironmentScope(prisma, actor, target.publicOrigin, {
    routeKey: target.routeKey, expectedEnvironmentId: family.environmentId, purpose,
    scope: family.threadId === null ? { kind: 'environment' } : { kind: 'thread', threadId: family.threadId },
  }, now)
  if (admission.executorId !== family.executorId || admission.authorizationRevision !== family.authorizationRevision
    || admission.sourceBinding !== family.sourceBinding
    || admission.connectionEpoch !== family.connectionEpoch.toString()) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  return admission
}

/** Public URL is supplied from trusted deployment origin plus the actual request path. */
export const requireT3CredentialUrl = (family: ExecutorT3CredentialFamily, publicUrl: string): void => {
  let url: URL
  try { url = new URL(publicUrl) } catch {
    throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
  }
  if (url.username || url.password || url.hash || !url.href.startsWith(family.publicBaseUrl)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
  }
}
