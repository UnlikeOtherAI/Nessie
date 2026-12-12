import type { CommsSourceAuthorityDeps, LivePersonDisplayResolver } from '@nessie/team-admin'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import type { PrismaClient } from '@prisma/client'

import type { DeepCrmConnection, resolveCustomerProvider } from '../customer-provider-resolution.js'
import type { resolveCrmRecordProvider } from '../crm-records/resolution.js'
import { createContactRecordReader, type ContactCrmDeps, type ContactRecordReader } from './record-reader.js'

/**
 * What the contact services share for one route registration: the CRM
 * reader's minute-long cache and the per-viewer evaluation throttle live in
 * this closure, never at module scope (horizontal-scaling invariant 1).
 */
export type ContactServiceDeps = ContactCrmDeps & {
  sourceAuthority?: CommsSourceAuthorityDeps
  personDisplays?:LivePersonDisplayResolver
  records: ContactRecordReader
  /** The API's own embedding model, for a viewer's re-claim of a sender name; null when it has none. */
  embeddingModel: string | null
  resolveRecordProvider?: typeof resolveCrmRecordProvider
  /**
   * True the first time in a minute a viewer opens a contact
   * (suggestions.md §2: once per 60 s per contact and viewer).
   */
  shouldEvaluate: (contactId: string, viewerId: string) => boolean
}

const EVALUATE_EVERY_MS = 60_000
const THROTTLE_LIMIT = 1000

export const createContactServiceDeps = (input: {
  sourceAuthority?: CommsSourceAuthorityDeps
  personDisplays?:LivePersonDisplayResolver
  prisma: PrismaClient
  encryptionKeyRing: Parameters<typeof createMcpSecretResolver>[1]
  deepCrm: DeepCrmConnection
  embeddingModel: string | null
  resolveProvider?: typeof resolveCustomerProvider
  resolveRecordProvider?: typeof resolveCrmRecordProvider
  now?: () => number
}): ContactServiceDeps => {
  const now = input.now ?? Date.now
  const crm: ContactCrmDeps = {
    prisma: input.prisma,
    secretResolver: createMcpSecretResolver(input.prisma, input.encryptionKeyRing),
    deepCrm: input.deepCrm,
    ...(input.resolveProvider ? { resolveProvider: input.resolveProvider } : {}),
  }
  const evaluated = new Map<string, number>()
  return {
    ...crm,
    sourceAuthority: input.sourceAuthority,
    personDisplays:input.personDisplays,
    ...(input.resolveRecordProvider ? { resolveRecordProvider: input.resolveRecordProvider } : {}),
    records: createContactRecordReader({ ...crm, now }),
    embeddingModel: input.embeddingModel,
    shouldEvaluate: (contactId, viewerId) => {
      const key = `${contactId}:${viewerId}`
      const last = evaluated.get(key)
      if (last !== undefined && now() - last < EVALUATE_EVERY_MS) return false
      evaluated.delete(key)
      if (evaluated.size >= THROTTLE_LIMIT) {
        const oldest = evaluated.keys().next().value
        if (oldest !== undefined) evaluated.delete(oldest)
      }
      evaluated.set(key, now())
      return true
    },
  }
}
