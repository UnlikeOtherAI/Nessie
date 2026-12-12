import { randomUUID } from 'node:crypto'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type {
  CreateInferenceCredentialBindingBody,
  InferenceCredentialBindingRecord,
} from '../contracts/inference-control-plane.js'
import {
  ensureProvider,
  mapCredentialBindingRecord,
  parseProviderCredentialBindings,
  serializeProviderCredentialBindings,
  type PrismaClient,
} from './inference-control-plane-core.js'

/**
 * Phase-0 secret-custody gate (security boundary hardening, Workstream 2, S2).
 *
 * The worker resolves a binding's `authSecretRef` as `process.env[ref]`, so a
 * caller-chosen ref would bind any deployment secret (DATABASE_URL, signing
 * keys, ...) as a bearer token to the caller's own endpoint. Until the
 * secret-store (`secret_*`) refs land, the control plane refuses new
 * caller-supplied env refs server-side. Persisted (grandfathered) rows are
 * untouched and keep resolving through the worker; the contract shape is
 * unchanged so old clients keep parsing. Operators configure inference
 * credentials at the deployment level.
 */
export class InferenceEnvRefForbiddenError extends Error {
  readonly code = 'INFERENCE_ENV_REF_FORBIDDEN'
  constructor() {
    super('INFERENCE_ENV_REF_FORBIDDEN')
    this.name = 'InferenceEnvRefForbiddenError'
  }
}

export const listInferenceCredentialBindings = async (
  prisma: PrismaClient,
  organizationId: string,
  providerId?: string,
): Promise<InferenceCredentialBindingRecord[]> => {
  const providers = await prisma.inferenceProvider.findMany({
    where: providerId
      ? { organizationId, id: providerId }
      : { organizationId },
    select: { id: true, organizationId: true, credentialBindings: true },
  })
  const bindings = providers
    .flatMap((provider) =>
      parseProviderCredentialBindings(provider.credentialBindings, {
        organizationId: provider.organizationId,
        providerId: provider.id,
      }),
    )
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  return bindings.map(mapCredentialBindingRecord)
}

export const createInferenceCredentialBinding = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: CreateInferenceCredentialBindingBody,
): Promise<InferenceCredentialBindingRecord> => {
  // Every credential-binding create carries a caller-chosen env ref, so the
  // write path is refused outright. Grandfathered rows keep working through
  // the worker resolver; this gate never touches existing rows.
  if (typeof input.authSecretRef === 'string' && input.authSecretRef.length > 0) {
    throw new InferenceEnvRefForbiddenError()
  }
  const provider = await ensureProvider(
    prisma,
    actorContext.tenant.organizationId,
    input.providerId,
  )
  if (!provider) {
    throw new Error('INFERENCE_PROVIDER_NOT_FOUND')
  }

  const now = new Date()
  const row = await prisma.inferenceProvider.findUniqueOrThrow({
    where: { id: provider.id },
    select: { id: true, organizationId: true, credentialBindings: true },
  })
  const existing = parseProviderCredentialBindings(row.credentialBindings, {
    organizationId: row.organizationId,
    providerId: row.id,
  })
  const binding = {
    id: randomUUID(),
    organizationId: actorContext.tenant.organizationId,
    providerId: provider.id,
    label: input.label,
    authSecretRef: input.authSecretRef,
    createdByActorId: actorContext.actor.actorId,
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
  }
  await prisma.inferenceProvider.update({
    where: { id: provider.id },
    data: {
      credentialBindings: serializeProviderCredentialBindings([binding, ...existing]),
    },
  })

  return mapCredentialBindingRecord(binding)
}

export const revokeInferenceCredentialBinding = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  bindingId: string,
): Promise<InferenceCredentialBindingRecord | null> => {
  const providers = await prisma.inferenceProvider.findMany({
    where: { organizationId: actorContext.tenant.organizationId },
    select: { id: true, organizationId: true, activeCredentialBindingId: true, credentialBindings: true },
  })
  const owner = providers.find((provider) =>
    parseProviderCredentialBindings(provider.credentialBindings, {
      organizationId: provider.organizationId,
      providerId: provider.id,
    }).some((b) => b.id === bindingId),
  )
  if (!owner) {
    return null
  }

  const now = new Date()
  const bindings = parseProviderCredentialBindings(owner.credentialBindings, {
    organizationId: owner.organizationId,
    providerId: owner.id,
  })
  let revoked = bindings.find((b) => b.id === bindingId)!
  const updatedBindings = bindings.map((b) => {
    if (b.id !== bindingId) return b
    revoked = { ...b, revokedAt: now, updatedAt: now }
    return revoked
  })

  await prisma.inferenceProvider.update({
    where: { id: owner.id },
    data: {
      credentialBindings: serializeProviderCredentialBindings(updatedBindings),
      ...(owner.activeCredentialBindingId === bindingId
        ? { activeCredentialBindingId: null, updatedByActorId: actorContext.actor.actorId }
        : {}),
    },
  })

  return mapCredentialBindingRecord(revoked)
}
