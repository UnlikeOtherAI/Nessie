import Ajv2020 from 'ajv/dist/2020.js'
import {
  BILLING_ORG_REGION_PATH,
  billingRegionViewV1JsonSchema,
  type BillingRegionV1,
  type BillingRegionViewV1,
} from '@unlikeotherai/billing-statement-protocol'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  createUoaBillingClient,
  createUoaBillingSubjectBody,
  invalidUoaBillingResponse,
  type UoaBillingClientDeps,
} from './uoa-billing-client.js'

/** UOA's organisation-billing read; its `billing_region` block is the one part Nessie shows. */
export const BILLING_ORG_BILLING_READ_PATH = '/billing/v1/organisation-billing' as const

const ajv = new Ajv2020.default({ allErrors: true, strict: true })
/** UOA's display model for the region, as the protocol states it: chosen region and currency, the suggestion, and
 * who may choose. */
const validateView = ajv.compile<BillingRegionViewV1>(billingRegionViewV1JsonSchema)

type Prisma = Parameters<typeof createUoaBillingClient>[0]

const view = (value: unknown, what: string): BillingRegionViewV1 =>
  validateView(value) ? value : invalidUoaBillingResponse(what)

/**
 * The organisation's billing region as UOA states it. UOA owns it; Nessie stores nothing and decides nothing
 * about it, including who may choose (`can_set`).
 */
export const getUoaBillingRegion = async (prisma: Prisma, actorContext: AuthorizedActionContext,
  deps?: UoaBillingClientDeps): Promise<BillingRegionViewV1> => {
  const client = await createUoaBillingClient(prisma, actorContext, deps)
  const read = await client.post(BILLING_ORG_BILLING_READ_PATH, createUoaBillingSubjectBody(client.subject))
  const block = read && typeof read === 'object' ? (read as { billing_region?: unknown }).billing_region : undefined
  return view(block, 'an invalid organisation billing region')
}

/**
 * Choose the organisation's billing region, once. UOA answers the same region again with the same view and no
 * write, a different one with `BILLING_REGION_IMMUTABLE`, and anyone but an owner or admin with
 * `BILLING_ORG_MANAGER_REQUIRED`; Nessie relays each.
 */
export const setUoaBillingRegion = async (prisma: Prisma, actorContext: AuthorizedActionContext,
  region: BillingRegionV1, deps?: UoaBillingClientDeps): Promise<BillingRegionViewV1> => {
  const client = await createUoaBillingClient(prisma, actorContext, deps)
  return view(await client.post(BILLING_ORG_REGION_PATH, { ...createUoaBillingSubjectBody(client.subject), region }),
    'an invalid billing region answer')
}
