import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { BILLING_SEATS_READ_PATH, BILLING_SEATS_CHECKOUT_PATH, seatPlansReadV1JsonSchema,
  seatCheckoutResultV1JsonSchema, type SeatPlansReadV1, type SeatCheckoutResultV1 } from '@unlikeotherai/billing-statement-protocol'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { BillingTeamPrisma } from './billing-team.js'
import { createUoaBillingClient, createUoaBillingSubjectBody, invalidUoaBillingResponse,
  UoaBillingError, type UoaBillingClientDeps } from './uoa-billing-client.js'
import { loadUoaCompanyBillingRead } from './uoa-company-billing-read.js'
import { hasExactUoaActionBody } from './uoa-billing-action.js'
import { assertStripeRedirectUrl } from './uoa-billing-redirect.js'

const ajv = new Ajv2020.default({ allErrors: true, strict: true })
addFormats.default(ajv)
const validateRead = ajv.compile<SeatPlansReadV1>(seatPlansReadV1JsonSchema)
const validateCheckout = ajv.compile<SeatCheckoutResultV1>(seatCheckoutResultV1JsonSchema)

export const getUoaBillingSeats = async (prisma: BillingTeamPrisma, actor: AuthorizedActionContext,
  deps: UoaBillingClientDeps = {}): Promise<SeatPlansReadV1> =>
  loadUoaCompanyBillingRead(await createUoaBillingClient(prisma, actor, deps), BILLING_SEATS_READ_PATH,
    validateRead, () => deps.now ? deps.now() * 1000 : Date.now())

export const checkoutUoaBillingSeats = async (prisma: BillingTeamPrisma, actor: AuthorizedActionContext,
  input: { offerId: string; termsVersion: 'company-standard-seat-v1'; accepted: true },
  deps: UoaBillingClientDeps = {}): Promise<SeatCheckoutResultV1> => {
  const client = await createUoaBillingClient(prisma, actor, deps)
  const now = () => deps.now ? deps.now() * 1000 : Date.now()
  const projection = await loadUoaCompanyBillingRead(client, BILLING_SEATS_READ_PATH, validateRead, now)
  const offer = projection.can_manage ? projection.offers.find(item => item.id === input.offerId) : null
  if (!offer) throw new UoaBillingError('UOA_BILLING_ACTION_UNAVAILABLE', 'This plan is unavailable. Please refresh.', 409)
  const action = offer.action
  if (action.method !== 'POST' || action.path !== BILLING_SEATS_CHECKOUT_PATH
    || !hasExactUoaActionBody(action.body, { ...createUoaBillingSubjectBody(client.subject),
      offer_id: input.offerId, terms_version: input.termsVersion, accepted: input.accepted })) {
    return invalidUoaBillingResponse('a changed Standard plan action')
  }
  const result = await client.post(action.path, action.body)
  if (!validateCheckout(result) || result.product !== 'nessie' || result.organisation_id !== client.subject.organizationId) {
    return invalidUoaBillingResponse('an invalid Standard checkout result')
  }
  assertStripeRedirectUrl(result.url, ['checkout.stripe.com'])
  if (Date.parse(result.expires_at) <= now()) return invalidUoaBillingResponse('an expired Standard checkout URL')
  return result
}
