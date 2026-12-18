import type { CommsCustomerSummary } from '@nessie/schemas'
import {
  CustomerProviderError,
  HubSpotHttpError,
  type CustomerProvider,
  type CustomerRecordSource,
} from '@nessie/team-admin'

import { classifyDeepCrmCallFailure } from '../run/deepcrm-transport.js'
import { CrmCaptureRefusal, CrmCaptureStandingUnavailable } from './website-chat-crm-identity.js'

/*
 * The two halves every unattended CRM capture shares: telling a CRM's "no"
 * from an outage, and finding a person by email or creating them. Used by
 * the website chat's visitor capture and Nessie Support's reporter capture.
 */

/** DeepCRM codes that mean "not now" rather than "no". */
const RETRYABLE_DEEPCRM_CODES: ReadonlySet<string> = new Set([
  'INTERNAL', 'TENANT_REPARENTING', 'IDEMPOTENCY_IN_PROGRESS',
])

export type CrmCaptureFailure = { kind: 'refusal'; refusal: CrmCaptureRefusal } | { kind: 'outage'; cause: string }

/** A refusal is the CRM or UOA saying no; anything that did not answer is an outage. */
export const classifyCrmCaptureFailure = (error: unknown): CrmCaptureFailure => {
  if (error instanceof CrmCaptureRefusal) return { kind: 'refusal', refusal: error }
  if (error instanceof CrmCaptureStandingUnavailable) return { kind: 'outage', cause: 'uoa_unavailable' }
  if (error instanceof HubSpotHttpError) {
    return error.status === 429 || error.status >= 500
      ? { kind: 'outage', cause: `hubspot_${error.status}` }
      : { kind: 'refusal', refusal: new CrmCaptureRefusal('crm_refused', `HUBSPOT_${error.status}`) }
  }
  if (error instanceof CustomerProviderError) {
    if (error.code === 'UNAUTHORIZED') {
      return { kind: 'refusal', refusal: new CrmCaptureRefusal('crm_refused', error.upstreamCode ?? 'UNAUTHORIZED') }
    }
    if (error.code === 'UPSTREAM_ERROR' && error.upstreamCode && !RETRYABLE_DEEPCRM_CODES.has(error.upstreamCode)) {
      return { kind: 'refusal', refusal: new CrmCaptureRefusal('crm_refused', error.upstreamCode) }
    }
    return { kind: 'outage', cause: error.upstreamCode ?? error.code }
  }
  const transport = classifyDeepCrmCallFailure(error)
  if (transport.kind === 'identity') return { kind: 'refusal', refusal: new CrmCaptureRefusal('identity_refused') }
  return { kind: 'outage', cause: transport.kind }
}

/** A person the CRM already holds under this email, or a new one; one race with another writer is re-read. */
export const findOrCreateCrmPerson = async (
  provider: CustomerProvider,
  input: { email: string; displayName: string; source: CustomerRecordSource; reason: string; idempotencyKey: string },
  assertCurrent?: () => Promise<void>,
): Promise<{ record: CommsCustomerSummary; created: boolean }> => {
  await assertCurrent?.()
  const [existing] = await provider.findByIdentity({ email: input.email })
  if (existing) return { record: existing, created: false }
  try {
    await assertCurrent?.()
    const record = await provider.create({
      displayName: input.displayName, email: input.email, source: input.source,
      reason: input.reason, idempotencyKey: input.idempotencyKey,
    })
    return { record, created: true }
  } catch (error) {
    const collided = (error instanceof CustomerProviderError && error.upstreamCode === 'DUPLICATE_FOUND')
      || (error instanceof HubSpotHttpError && error.status === 409)
    if (!collided) throw error
    await assertCurrent?.()
    const [found] = await provider.findByIdentity({ email: input.email })
    if (!found) throw error
    return { record: found, created: false }
  }
}
