import { createHash } from 'node:crypto'

import { clientsWritersEnabled } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

import { isJsonRecord } from './trigger-core.js'

/*
 * The work a schedule's carried person approved
 * (docs/standards/clients-crm-records.md → "Reads"). A scheduled run reads
 * client records and next steps as the person who set the schedule up. That
 * authority is bound to the instructions and the destination that person
 * saved: a digest of both is stored beside the launch origin when they create
 * or change the schedule themself, on their own request. Anybody else may
 * still change the schedule, and it keeps running, but it carries nobody
 * until a person sets it again with their own authority (Reauthorize).
 *
 * Until the writers release (`NESSIE_CLIENTS_WRITERS`, docs/deployment/configuration.md)
 * nothing stores the digest and nothing trusts one: the previous build's API
 * does not own the key, so a stored digest is not yet safe to believe, and a
 * carried read asks for Reauthorize as it does for a schedule nobody approved.
 */

export const CARRIED_AUTHORITY_CONFIG_KEY = 'carriedAuthority'

const CarriedAuthoritySchema = z.object({
  userId: z.string().min(1),
  digest: z.string().regex(/^[0-9a-f]{64}$/u),
}).strict()

export type CarriedWork = { targetChannelId: string | null; targetThreadId: string | null }

/** The saved instructions, as a fire reads them (`extractTriggerInstruction`). */
const instructionsOf = (config: unknown): string | null => {
  const prompt = isJsonRecord(config) ? config['prompt'] : undefined
  return typeof prompt === 'string' && prompt.trim().length > 0 ? prompt.trim() : null
}

export const carriedAuthorityDigest = (userId: string, config: unknown, work: CarriedWork): string =>
  createHash('sha256').update(JSON.stringify(['nessie:carried-authority:v1', userId, instructionsOf(config),
    work.targetChannelId, work.targetThreadId])).digest('hex')

/** The config with the approval of `userId` over its current instructions and this destination. */
export const stampCarriedAuthority = (
  config: Record<string, unknown>, userId: string, work: CarriedWork,
): Record<string, unknown> => {
  if (!clientsWritersEnabled()) {
    const unstamped = { ...config }
    delete unstamped[CARRIED_AUTHORITY_CONFIG_KEY]
    return unstamped
  }
  return { ...config, [CARRIED_AUTHORITY_CONFIG_KEY]: { userId, digest: carriedAuthorityDigest(userId, config, work) } }
}

/** Whether `userId` approved exactly the instructions and destination the schedule holds now. */
export const carriedAuthorityHolds = (config: unknown, userId: string, work: CarriedWork): boolean => {
  if (!clientsWritersEnabled()) return false
  const stored = CarriedAuthoritySchema.safeParse(isJsonRecord(config)
    ? config[CARRIED_AUTHORITY_CONFIG_KEY] : undefined)
  return stored.success && stored.data.userId === userId
    && stored.data.digest === carriedAuthorityDigest(userId, config, work)
}

/** Did the instructions or the destination change between two saved versions? */
export const carriedWorkChanged = (
  before: { config: unknown } & CarriedWork, after: { config: unknown } & CarriedWork,
): boolean => instructionsOf(before.config) !== instructionsOf(after.config)
  || before.targetChannelId !== after.targetChannelId || before.targetThreadId !== after.targetThreadId

/**
 * The person themself, on their own request: a signed-in user acting as
 * `userId`, not through a paired agent's credential or an agent's tool call.
 */
export const approvesAsCarriedPerson = (
  actorContext: AuthorizedActionContext | undefined, userId: string | null,
): userId is string => Boolean(userId) && actorContext?.actor.actorType === 'user'
  && actorContext.actor.actorId === userId && !actorContext.actionContext.agentCredentialId
  && !actorContext.actionContext.agentId
