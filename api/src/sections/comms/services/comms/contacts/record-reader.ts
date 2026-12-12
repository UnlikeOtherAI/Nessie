import type { SecretResolver } from '@nessie/mcp-manage'
import type { CommsCrmAuthority, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, CommsCustomerKey, CommsCustomerSummary } from '@nessie/schemas'

import { CustomerProviderError, type CustomerProvider } from '../customer-provider.js'
import {
  customerViewer,
  resolveCustomerProvider,
  type CustomerViewer,
  type DeepCrmConnection,
} from '../customer-provider-resolution.js'

/**
 * Live reads of the CRM records contacts are linked to
 * (contact-identities/identity-model.md §7). Nessie stores no record field;
 * a screen that shows a linked contact's name, lifecycle, email or phone reads
 * it here, under the viewer, through the same facade the Contacts directory
 * uses.
 */

export type ContactRecordRead =
  | { status: 'ready'; record: CommsCustomerSummary }
  | { status: 'restricted' }
  | { status: 'unavailable'; reason: 'UNAVAILABLE' | 'UPSTREAM_ERROR' | 'INVALID_RESPONSE' }

export type ContactCrmDeps = {
  prisma: PrismaClient
  secretResolver: SecretResolver
  deepCrm: DeepCrmConnection
  /** The provider factory; tests put a stub CRM here. */
  resolveProvider?: typeof resolveCustomerProvider
}

/** The person a contact service reads the CRM as, for this request. */
export const contactViewer = (actor: AuthorizedActionContext): CustomerViewer =>
  customerViewer(actor, actor.actionContext.requestId)

/** The scoped key a record link names, in the form the adapters build it. */
export const contactRecordKey = (authority: CommsCrmAuthority, recordId: string): CommsCustomerKey => ({
  provider: authority.provider,
  orgId: authority.externalOrgId ?? authority.organizationId,
  teamId: authority.externalTeamId ?? authority.teamId,
  recordId,
})

/** The authority's CRM under one person: HubSpot's team token, DeepCRM's reader sign-in. */
export const contactCrmProvider = (
  deps: ContactCrmDeps,
  authority: CommsCrmAuthority,
  viewer: CustomerViewer,
): Promise<CustomerProvider> => (deps.resolveProvider ?? resolveCustomerProvider)({
  authority,
  viewer,
  secretResolver: deps.secretResolver,
  deepCrm: deps.deepCrm,
})

const classify = (error: CustomerProviderError): ContactRecordRead =>
  error.code === 'UNAUTHORIZED' ? { status: 'restricted' } : { status: 'unavailable', reason: error.code }

const RECORD_TTL_MS = 60_000
const RECORD_CACHE_LIMIT = 500
const READ_CONCURRENCY = 4

export type ContactRecordReader = {
  /** Each record's read under this viewer, from a minute-old answer when there is one. */
  read(
    actor: AuthorizedActionContext,
    authority: CommsCrmAuthority,
    recordIds: string[],
  ): Promise<Map<string, ContactRecordRead>>
}

/**
 * Answers are kept for a minute per authority, per viewer and per record —
 * DeepCRM applies each person's visibility, so one person's answer is never
 * another's — in a bounded read-through map that is never an authorization
 * input and lives in the route factory's closure (horizontal-scaling
 * invariant 1: a replica that misses asks the CRM again). An outage is
 * remembered too, so a CRM that times out costs one timeout a minute, not one
 * per list row.
 */
export const createContactRecordReader = (
  deps: ContactCrmDeps & { now?: () => number },
): ContactRecordReader => {
  const now = deps.now ?? Date.now
  const cache = new Map<string, { at: number; read: ContactRecordRead }>()
  const remember = (key: string, read: ContactRecordRead) => {
    cache.delete(key)
    if (cache.size >= RECORD_CACHE_LIMIT) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(key, { at: now(), read })
  }
  return {
    async read(actor, authority, recordIds) {
      const results = new Map<string, ContactRecordRead>()
      const cacheKey = (recordId: string) => [
        authority.id, authority.updatedAt.getTime(), actor.actor.actorId, recordId,
      ].join(':')
      const missing: string[] = []
      for (const recordId of new Set(recordIds)) {
        const cached = cache.get(cacheKey(recordId))
        if (cached && now() - cached.at < RECORD_TTL_MS) results.set(recordId, cached.read)
        else missing.push(recordId)
      }
      if (missing.length === 0) return results
      let provider: CustomerProvider
      try {
        provider = await contactCrmProvider(deps, authority, contactViewer(actor))
      } catch (error) {
        if (!(error instanceof CustomerProviderError)) throw error
        for (const recordId of missing) {
          results.set(recordId, classify(error))
          remember(cacheKey(recordId), classify(error))
        }
        return results
      }
      const queue = [...missing]
      const worker = async () => {
        for (let recordId = queue.shift(); recordId !== undefined; recordId = queue.shift()) {
          let read: ContactRecordRead
          try {
            const record = await provider.get(recordId)
            read = record ? { status: 'ready', record } : { status: 'restricted' }
          } catch (error) {
            if (!(error instanceof CustomerProviderError)) throw error
            read = classify(error)
          }
          results.set(recordId, read)
          remember(cacheKey(recordId), read)
        }
      }
      await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, missing.length) }, worker))
      return results
    },
  }
}
