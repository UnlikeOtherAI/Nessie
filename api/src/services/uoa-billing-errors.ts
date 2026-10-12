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
      // UOA's own refusal of an SMS billing action, relayed by its code (`BILLING_SMS_MOBILE_NUMBER_UNAVAILABLE`).
      | `BILLING_SMS_${string}`,
    message: string,
    public readonly statusCode: number,
  ) {
    super(message)
    this.name = 'UoaBillingError'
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

/**
 * What a non-2xx billing response becomes. An SMS prepaid refusal must be exactly UOA's own; any other SMS billing
 * refusal is relayed by its `BILLING_SMS_*` code from the error body, so a person is told why ("that number can't
 * be billed") rather than that billing said no. Session renewal and permission keep their own codes.
 */
export const uoaBillingRefusal = async (response: Response, path: string): Promise<UoaBillingError> => {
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
  const forbidden = response.status === 403
  const relayedStatus = [400, 404, 409, 410, 422, 503].includes(
    response.status,
  )
  let safeStatus = relayedStatus ? response.status : 502
  let code: UoaBillingError['code'] = 'UOA_BILLING_UPSTREAM_REJECTED'
  let message = `UnlikeOtherAI billing rejected the request with status ${response.status}.`
  const refused = relayedStatus && path.startsWith('/billing/v1/sms/')
    ? await readUoaBillingJson(response).catch(() => null) : null
  const refusal = refused && typeof refused === 'object' && !Array.isArray(refused)
    ? (refused as Record<string, unknown>).code : undefined
  if (typeof refusal === 'string' && /^BILLING_SMS_[A-Z0-9_]{1,64}$/.test(refusal)) {
    code = refusal as `BILLING_SMS_${string}`
    message = `UnlikeOtherAI billing refused the SMS action (${refusal}).`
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
  return new UoaBillingError(code, message, safeStatus)
}
