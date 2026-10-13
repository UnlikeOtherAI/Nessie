import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { storageReadV1JsonSchema, storageMandateResultV1JsonSchema, storageRecoveryResultV1JsonSchema,
  type StorageReadV1, type StorageMandateResultV1, type StorageRecoveryResultV1 } from '@unlikeotherai/billing-statement-protocol'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { BillingTeamPrisma } from './billing-team.js'
import { createUoaBillingClient, createUoaBillingSubjectBody, invalidUoaBillingResponse,
  UoaBillingError, type UoaBillingClient, type UoaBillingClientDeps } from './uoa-billing-client.js'
import { hasExactUoaActionBody } from './uoa-billing-action.js'
import { assertStripeRedirectUrl } from './uoa-billing-redirect.js'

const ajv = new Ajv2020.default({ allErrors: true, strict: true })
addFormats.default(ajv)
const validate = ajv.compile<StorageReadV1>(storageReadV1JsonSchema)
const validateMandate = ajv.compile<StorageMandateResultV1>(storageMandateResultV1JsonSchema)
const validateRecovery = ajv.compile<StorageRecoveryResultV1>(storageRecoveryResultV1JsonSchema)

/** This host carries UOA-verified existing invoices; it never starts a new purchase. */
const assertInvoiceUrl = (value: string | null): void => {
  if (value === null) return
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !['invoice.stripe.com', 'pay.stripe.com'].includes(url.hostname)
      || (url.port && url.port !== '443') || url.username || url.password) throw new Error('Invalid invoice URL')
  } catch {
    invalidUoaBillingResponse('an invalid storage invoice URL')
  }
}

export const loadUoaBillingStorage = async (client: UoaBillingClient, now = Date.now): Promise<StorageReadV1> => {
  const value = await client.post('/billing/v1/storage', createUoaBillingSubjectBody(client.subject))
  if (!validate(value) || value.product !== 'nessie' || value.organisation_id !== client.subject.organizationId
    || value.subject.team_id !== client.subject.teamId || value.subject.user_id !== client.subject.userId) {
    return invalidUoaBillingResponse('an invalid storage projection')
  }
  if (value.can_manage) {
    const receivedAt = now()
    const observed = Date.parse(value.observed_at)
    const expires = Date.parse(value.valid_until)
    if (observed > receivedAt || expires <= receivedAt || expires - receivedAt > 60_000 || expires <= observed) {
      return invalidUoaBillingResponse('an expired storage projection')
    }
    assertInvoiceUrl(value.pending_expansion?.invoice_url ?? null)
    for (const recovery of value.payment_recoveries) assertInvoiceUrl(recovery.invoice_url)
  }
  return value
}

export const getUoaBillingStorage = async (prisma: BillingTeamPrisma, actor: AuthorizedActionContext,
  deps: UoaBillingClientDeps = {}): Promise<StorageReadV1> =>
  loadUoaBillingStorage(await createUoaBillingClient(prisma, actor, deps),
    () => deps.now ? deps.now() * 1000 : Date.now())

export const setupUoaBillingStorage = async (prisma: BillingTeamPrisma, actor: AuthorizedActionContext,
  input: { catalogId: string; consentVersion: string; accepted: true }, deps: UoaBillingClientDeps = {}): Promise<StorageMandateResultV1> => {
  const client = await createUoaBillingClient(prisma, actor, deps)
  const now = () => deps.now ? deps.now() * 1000 : Date.now()
  const storage = await loadUoaBillingStorage(client, now)
  const action = storage.can_manage ? storage.setup?.action : null
  if (!action) throw new UoaBillingError('UOA_BILLING_ACTION_UNAVAILABLE', 'Storage setup is unavailable. Please refresh.', 409)
  if (action.method !== 'POST' || action.path !== '/billing/v1/storage/mandate'
    || !hasExactUoaActionBody(action.body, { ...createUoaBillingSubjectBody(client.subject),
      catalog_id: input.catalogId, consent_version: input.consentVersion, accepted: input.accepted })) {
    return invalidUoaBillingResponse('a changed storage consent action')
  }
  const result = await client.post(action.path, action.body)
  if (!validateMandate(result) || result.product !== 'nessie' || result.organisation_id !== client.subject.organizationId) {
    return invalidUoaBillingResponse('an invalid storage setup result')
  }
  if (result.state === 'open') {
    assertStripeRedirectUrl(result.url, ['checkout.stripe.com'])
    if (Date.parse(result.expires_at) <= now()) return invalidUoaBillingResponse('an expired storage setup URL')
  }
  return result
}

export const recoverUoaBillingStorage = async (prisma: BillingTeamPrisma, actor: AuthorizedActionContext,
  expansionId: string, deps: UoaBillingClientDeps = {}): Promise<StorageRecoveryResultV1> => {
  const client = await createUoaBillingClient(prisma, actor, deps)
  const storage = await loadUoaBillingStorage(client, () => deps.now ? deps.now() * 1000 : Date.now())
  const action = storage.can_manage ? storage.pending_expansion?.recovery_action : null
  if (!action) throw new UoaBillingError('UOA_BILLING_ACTION_UNAVAILABLE', 'Storage recovery is unavailable. Please refresh.', 409)
  if (action.method !== 'POST' || action.path !== '/billing/v1/storage/recover'
    || !hasExactUoaActionBody(action.body, { ...createUoaBillingSubjectBody(client.subject), expansion_id: expansionId })) {
    return invalidUoaBillingResponse('an invalid storage recovery action')
  }
  const result = await client.post(action.path, action.body)
  if (!validateRecovery(result) || result.product !== 'nessie' || result.organisation_id !== client.subject.organizationId
    || result.expansion_id !== expansionId) return invalidUoaBillingResponse('an invalid storage recovery result')
  return result
}
