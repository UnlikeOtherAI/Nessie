import { BILLING_CONTEXT_ERROR_CODES, BILLING_CREDITS_TOP_UP_PATH,
  BILLING_CUSTOMER_INVOICES_LIST_PATH, BILLING_TEAM_OVERVIEW_PATH } from '@unlikeotherai/billing-statement-protocol'

/** UnlikeOtherAI billing's refusals as Nessie relays them: a code of a closed vocabulary and a safe status. */
export class UoaBillingError extends Error {
  constructor(
    public readonly code:
      | 'UOA_BILLING_ACTION_INVALID'
      | 'UOA_BILLING_ACTION_UNAVAILABLE'
      | 'UOA_BILLING_CONTEXT_MISMATCH'
      | 'UOA_BILLING_FORBIDDEN'
      | 'UOA_BILLING_REAUTH_REQUIRED'
      | 'UOA_BILLING_RUN_NOT_FOUND'
      | 'UOA_BILLING_RESPONSE_INVALID'
      | 'UOA_BILLING_SSO_REQUIRED'
      | 'UOA_BILLING_UNCONFIGURED'
      | 'UOA_BILLING_UPSTREAM_REJECTED'
      | (typeof BILLING_CONTEXT_ERROR_CODES)[number]
      | 'BILLING_ADDON_HISTORY_RECONCILIATION_REQUIRED'
      | 'BILLING_TEAM_ACCESS_REQUIRED'
      // UOA's own refusal of an SMS or billing-region action, relayed by its code
      // (`BILLING_SMS_MOBILE_NUMBER_UNAVAILABLE`, `BILLING_REGION_REQUIRED`, `BILLING_ORG_MANAGER_REQUIRED`).
      | `BILLING_SMS_${string}` | `BILLING_REGION_${string}` | 'BILLING_ORG_MANAGER_REQUIRED'
      | `BILLING_VOICE_${string}`
      // A region-currency top-up while UOA can read no exchange rate (credits protocol 2.1.0).
      | 'BILLING_CREDIT_FX_RATE_UNAVAILABLE',
    message: string,
    public readonly statusCode: number,
    public readonly upstream?: { statusCode: number; code?: string },
  ) {
    super(message)
    this.name = 'UoaBillingError'
  }

  get upstreamStatus(): number | undefined {
    return this.upstream?.statusCode
  }
}

export const invalidUoaBillingResponse = (description: string): never => {
  throw new UoaBillingError(
    'UOA_BILLING_RESPONSE_INVALID',
    `UnlikeOtherAI billing returned ${description}.`,
    502,
  )
}

export const readUoaBillingJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.json()
  } catch {
    throw new UoaBillingError(
      'UOA_BILLING_RESPONSE_INVALID',
      'UnlikeOtherAI billing returned a non-JSON response.',
      502,
    )
  }
}

/** The `code` of UOA's error body, or undefined when there is none to read. */
const readCode = async (response: Response): Promise<string | undefined> => {
  let body: unknown
  try { body = await readUoaBillingJson(response.clone()) }
  catch { return undefined }
  const code = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>).code
    : undefined
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,127}$/.test(code) ? code : undefined
}

/**
 * What a non-2xx billing response becomes. An SMS prepaid refusal must be exactly UOA's own; any other SMS billing
 * refusal is relayed by its `BILLING_SMS_*` code from the error body, so a person is told why ("that number can't
 * be billed") rather than that billing said no. Session renewal and permission keep their own codes.
 */
export const uoaBillingRefusal = async (response: Response, path: string): Promise<UoaBillingError> => {
  if (response.status === 403 && path === BILLING_TEAM_OVERVIEW_PATH
    && await readCode(response) === 'BILLING_TEAM_ACCESS_REQUIRED') {
    return new UoaBillingError('BILLING_TEAM_ACCESS_REQUIRED',
      'UnlikeOtherAI requires access to this selected team.', 403)
  }
  if (response.status === 402 && path.startsWith('/billing/v1/voice/')) {
    const value = await readUoaBillingJson(response) as Record<string, unknown> | null
    if (value && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length === 3
      && value.code === 'BILLING_VOICE_INSUFFICIENT_CREDITS'
      && value.reason === 'insufficient_prepaid_credits' && value.can_dispatch === false) {
      return new UoaBillingError('BILLING_VOICE_INSUFFICIENT_CREDITS',
        'There are not enough prepaid credits for this call.', 402)
    }
    return new UoaBillingError('UOA_BILLING_RESPONSE_INVALID',
      'UnlikeOtherAI billing returned an invalid voice prepaid refusal.', 502)
  }
  if (response.status === 402 && path.startsWith('/billing/v1/sms/')) {
    const value = await readUoaBillingJson(response) as Record<string, unknown> | null
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 3
      && value.code === 'BILLING_SMS_INSUFFICIENT_CREDITS'
      && value.reason === 'insufficient_prepaid_credits' && value.can_dispatch === false) {
      return new UoaBillingError('BILLING_SMS_INSUFFICIENT_CREDITS',
        'There are not enough prepaid credits for this SMS operation.', 402)
    }
    return new UoaBillingError('UOA_BILLING_RESPONSE_INVALID',
      'UnlikeOtherAI billing returned an invalid SMS prepaid refusal.', 502)
  }
  const reauthRequired = response.status === 401
  const sourceCode = [400, 409].includes(response.status) ? await readCode(response) : undefined
  const contextCode = BILLING_CONTEXT_ERROR_CODES.find((code) => code === sourceCode)
  if (contextCode && response.status === (contextCode === 'BILLING_CONTEXT_INVALID' ? 400 : 409)) {
    return new UoaBillingError(contextCode, 'Refresh billing details before trying this action again.', response.status)
  }
  if (response.status === 409 && path === BILLING_CUSTOMER_INVOICES_LIST_PATH
    && sourceCode === 'BILLING_ADDON_HISTORY_RECONCILIATION_REQUIRED') {
    return new UoaBillingError(sourceCode, 'Invoice history is awaiting reconciliation.', 409)
  }
  // A region choice by somebody who is not an owner or admin is UOA's own refusal, said as such.
  const managerRequired = response.status === 403
    && (path === '/billing/v1/organisation-billing/region' || path === '/billing/v1/organisation/region')
    && await readCode(response) === 'BILLING_ORG_MANAGER_REQUIRED'
  if (managerRequired) return new UoaBillingError('BILLING_ORG_MANAGER_REQUIRED',
    'UnlikeOtherAI billing refused the region choice (BILLING_ORG_MANAGER_REQUIRED).', 403)
  // A GBP or EUR top-up's checkout while no exchange rate can be read: worth trying again later, and said so.
  if (response.status === 503 && path === BILLING_CREDITS_TOP_UP_PATH
    && await readCode(response) === 'BILLING_CREDIT_FX_RATE_UNAVAILABLE') {
    return new UoaBillingError('BILLING_CREDIT_FX_RATE_UNAVAILABLE',
      'UnlikeOtherAI billing can read no exchange rate for this top-up (BILLING_CREDIT_FX_RATE_UNAVAILABLE).', 503)
  }
  const forbidden = response.status === 403
  const relayedStatus = [400, 404, 409, 410, 422, 429, 503].includes(
    response.status,
  )
  let safeStatus = relayedStatus ? response.status : 502
  let code: UoaBillingError['code'] = 'UOA_BILLING_UPSTREAM_REJECTED'
  let message = `UnlikeOtherAI billing rejected the request with status ${response.status}.`
  const refusal = relayedStatus && (path.startsWith('/billing/v1/sms/')
    || path.startsWith('/billing/v1/organisation-billing') || path === '/billing/v1/organisation/region') ? await readCode(response) : undefined
  if (refusal && /^BILLING_(SMS|REGION)_[A-Z0-9_]{1,64}$/.test(refusal)) {
    code = refusal as `BILLING_SMS_${string}` | `BILLING_REGION_${string}`
    message = `UnlikeOtherAI billing refused the action (${refusal}).`
  }
  if (reauthRequired) {
    safeStatus = 401
    code = 'UOA_BILLING_REAUTH_REQUIRED'
    message = 'UnlikeOtherAI requires this session to renew before billing can continue.'
  } else if (forbidden) {
    safeStatus = 403
    code = 'UOA_BILLING_FORBIDDEN'
    message = 'UnlikeOtherAI rejected this billing action.'
  }
  return new UoaBillingError(code, message, safeStatus, {
    statusCode: response.status, code: await readCode(response),
  })
}
