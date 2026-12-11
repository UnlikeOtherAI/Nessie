import { z } from 'zod'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { matchesCapturedHumanAuthority } from '@nessie/runtime'
import { executorT3ToolOperations } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import { readT3ActorToolGrantStatus } from './actor-tool-grant.js'

const operation = z.object({ method: z.string(), command: z.string().optional() }).strict().transform((input, ctx) => {
  if (input.method === 'orchestration.shellSnapshot' && input.command === undefined) {
    return { method: 'orchestration.shellSnapshot' as const }
  }
  const original = executorT3ToolOperations().find(item => item.kind === 'finite'
    && item.method === input.method && item.command === input.command)
  if (!original) {
    ctx.addIssue({ code: 'custom', message: 'Unknown finite operation' })
    return z.NEVER
  }
  return { method: original.method, ...(original.command ? { command: original.command } : {}) }
})
const scope = z.discriminatedUnion('kind', [z.object({ kind: z.literal('environment') }).strict(),
  z.object({ kind: z.literal('thread'), threadId: z.string().min(1) }).strict()])
const actorReference = z.object({
  version: z.literal(1), kind: z.literal('actor'), actor: AuthorizedActionContextSchema,
  initiation: z.object({ version: z.literal(1), entrypoint: z.enum(['mcp', 'gateway']),
    actorType: z.enum(['user', 'agent']), actorId: z.string().uuid(),
    launchOrigin: z.object({
      parentRunId: z.string().uuid(), parentTriggerId: z.string().uuid(), parentDeliveryId: z.string().uuid(),
      rootTriggerId: z.string().uuid(), rootDeliveryId: z.string().uuid(), responsibleSubject: z.string().min(1),
    }).strict().optional(),
    pairedLaunchOrigin: z.object({ grantId: z.string().uuid(), commandId: z.string().min(1),
      triggerId: z.string().uuid(), deliveryId: z.string().uuid(), requestDigest: z.string().length(64),
    }).strict().optional(),
  }).strict(),
  target: z.object({ executorId: z.string().uuid(), environmentId: z.string().min(1), routeKey: z.string().min(1),
    publicOrigin: z.string().url(), sources: z.array(z.object({ scope, sourceBinding: z.string().min(1),
      authorizationRevision: z.number().int().nonnegative(), connectionEpoch: z.string().regex(/^\d+$/),
    }).strict()).min(1) }).strict(),
  purpose: z.enum(['read', 'command']), operation, expiresAt: z.string().datetime(),
}).strict()
const credentialReference = z.object({ version: z.literal(1), kind: z.enum(['access', 'socket']),
  familyId: z.string().uuid(), credentialId: z.string().uuid(), humanAuthority: AuthorizedActionContextSchema,
}).strict()
const absent = (): { current: boolean; expiresAt: Date | null } => ({ current: false, expiresAt: null })

/** Protected relay JSON only. This unlocked snapshot can invalidate a lease; it
 * cannot mint authority, refresh a deadline, or replace canonical reconsumption.
 * Database failures propagate. Malformed references are a categorical negative.
 */
export const readT3OperationReferenceStatus = async (
  tx: T3CredentialDb, reference: unknown,
): Promise<{ current: boolean; expiresAt: Date | null }> => {
  const actor = actorReference.safeParse(reference)
  if (actor.success) {
    const value = actor.data
    if (value.initiation.actorId !== value.actor.actor.actorId
      || value.initiation.actorType !== value.actor.actor.actorType
      || Date.parse(value.expiresAt) <= Date.now()) return absent()
    const grant = await readT3ActorToolGrantStatus(
      tx, value.actor, value.purpose, value.operation, value.initiation.entrypoint,
    )
    if (!grant.current) return absent()
    const expiresAt = new Date(Math.min(Date.parse(value.expiresAt), grant.expiresAt?.getTime() ?? Infinity))
    return { current: expiresAt.getTime() > Date.now(), expiresAt }
  }
  const credential = credentialReference.safeParse(reference)
  if (!credential.success) return absent()
  const value = credential.data
  const family = await tx.executorT3CredentialFamily.findUnique({ where: { id: value.familyId } })
  if (!family || family.revokedAt || family.expiresAt.getTime() <= Date.now()
    || !matchesCapturedHumanAuthority(family.humanAuthority, value.humanAuthority)
    || family.userId !== value.humanAuthority.actor.actorId
    || family.organizationId !== value.humanAuthority.tenant.organizationId
    || family.teamId !== value.humanAuthority.tenant.teamId) return absent()
  const saved = await tx.executorT3Credential.findUnique({ where: { id: value.credentialId } })
  if (!saved || saved.revokedAt || saved.familyId !== family.id || saved.kind !== value.kind
    || value.kind === 'socket' && !saved.consumedAt) return absent()
  const access = value.kind === 'socket' && saved.parentId
    ? await tx.executorT3Credential.findUnique({ where: { id: saved.parentId } }) : saved
  if (!access || access.kind !== 'access' || access.familyId !== family.id || access.revokedAt || access.consumedAt
    || access.expiresAt.getTime() <= Date.now()) return absent()
  const expiresAt = new Date(Math.min(family.expiresAt.getTime(), access.expiresAt.getTime()))
  return { current: expiresAt.getTime() > Date.now(), expiresAt }
}
