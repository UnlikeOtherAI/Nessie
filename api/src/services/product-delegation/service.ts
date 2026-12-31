import { pinnedFetch } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { AgentAccessScope, PrismaClient } from '@prisma/client'
import type { JWTVerifyGetKey } from 'jose'

import type { AgentConnectionTeam } from '../mcp-agent/agent-teams.js'
import { resolveUoaBaseUrl } from '../uoa-base-url.js'
import type { authorizeUoaRequest } from '../uoa-request-authorization.js'
import { admitProductPerson, type ProductRefusal } from './person.js'
import {
  ProductProofError, signingKeys, SigningKeysUnavailableError, verifyProductProofs,
  type ProductProofs, type SigningKeysFetch,
} from './proofs.js'
import { consumeProductRequest } from './receipts.js'
import {
  parseProductRegistry, PRODUCT_DELEGATIONS_ENV, productForBearer, type ProductRegistration,
} from './registry.js'

/** All a product's call can hold, whatever its register entry lists. */
const PRODUCT_SCOPES: readonly AgentAccessScope[] = ['boards_read', 'boards_write']

/** One admitted call of another product: which one, and the only team it reaches. */
export type ProductDelegation = {
  product: string
  scopes: AgentAccessScope[]
  team: AgentConnectionTeam
}

export type ProductAdmission =
  | { ok: true; actorContext: AuthorizedActionContext; delegation: ProductDelegation }
  | ProductRefusal

export type ProductDelegationService = {
  /** Null for every credential that is not a registered product's key; the caller goes on as before. */
  registrationFor: (bearer: string) => ProductRegistration | null
  admit: (
    registration: ProductRegistration,
    call: { audience: string; body: unknown; headers: Record<string, unknown> },
  ) => Promise<ProductAdmission>
}

/**
 * Lets another UnlikeOtherAI product act in Nessie for the person using it
 * (docs/standards/product-delegation.md). Nothing about a person is stored: each call carries the
 * product's key, UnlikeOtherAI's pass for the person and the product's signature under that one call.
 */
export const createProductDelegationService = (
  prisma: PrismaClient,
  deps: {
    authorize: typeof authorizeUoaRequest
    /** Tests serve the key sets; production dials them through the pinned egress transport. */
    fetchKeys?: SigningKeysFetch
    now?: () => Date
    registry: readonly ProductRegistration[]
    uoaIssuer: string
  },
): ProductDelegationService => {
  const fetchKeys = deps.fetchKeys ?? pinnedFetch
  const now = deps.now ?? (() => new Date())
  const uoaKeys = signingKeys(`${deps.uoaIssuer}/oauth/jwks.json`, fetchKeys)
  const contextKeys = new Map<string, JWTVerifyGetKey>(
    deps.registry.map(({ contextJwksUrl, name }) => [name, signingKeys(contextJwksUrl, fetchKeys)]))

  return {
    registrationFor: (bearer) => productForBearer(deps.registry, bearer),
    admit: async (registration, call) => {
      const at = now()
      let proofs: ProductProofs
      try {
        proofs = await verifyProductProofs({
          ...call, now: at, registration, uoaIssuer: deps.uoaIssuer,
          keys: { context: contextKeys.get(registration.name)!, uoa: uoaKeys },
        })
      } catch (error) {
        if (error instanceof ProductProofError) {
          return { ok: false, status: 401, code: error.code, message: error.message }
        }
        if (error instanceof SigningKeysUnavailableError) {
          return { ok: false, status: 503, code: 'PRODUCT_KEYS_UNAVAILABLE',
            message: 'The signatures on this call could not be checked. Please retry.' }
        }
        throw error
      }
      const { requestId, usableUntil } = proofs
      if (!await consumeProductRequest(prisma, { now: at, product: registration.name, requestId, usableUntil })) {
        return { ok: false, status: 401, code: 'PRODUCT_REQUEST_REPLAYED', message: 'This call was already made.' }
      }
      const person = await admitProductPerson(prisma, { product: registration.name, proofs }, deps.authorize)
      return person.ok
        ? { ok: true, actorContext: person.actorContext,
          delegation: { product: registration.name, scopes: [...PRODUCT_SCOPES], team: person.team } }
        : person
    },
  }
}

/** Null when no product is registered. A malformed register stops the API from starting. */
export const createProductDelegationServiceFromEnv = (
  prisma: PrismaClient,
  deps: { authorize: typeof authorizeUoaRequest },
  env: NodeJS.ProcessEnv = process.env,
): ProductDelegationService | null => {
  const value = env[PRODUCT_DELEGATIONS_ENV]?.trim()
  if (!value) return null
  return createProductDelegationService(prisma, {
    ...deps, registry: parseProductRegistry(value), uoaIssuer: resolveUoaBaseUrl(env),
  })
}
