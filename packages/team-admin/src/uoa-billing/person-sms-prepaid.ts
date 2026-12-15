import type { PrismaClient } from '@prisma/client'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { SmsDomainError } from '../sms-domain.js'
import type { SmsPrepaidAuthority } from '../sms-prepaid.js'
import { smsDestinationCountry } from '../sms-provider-lookup.js'
import type { SmsProviderContext } from '../sms-provider-request.js'
import { createUoaSmsRuntime } from '../sms-uoa-runtime.js'
import { createUoaBillingClient } from './client.js'
import { UoaBillingError } from './errors.js'
import { createUoaSmsBilling } from './sms.js'

/**
 * A person's text is paid from the team's prepaid credits: UOA's machine
 * runtime holds and settles it, and a billing actor signed for that person —
 * their exact UOA user, organisation, team and session epoch — reserves it,
 * for the channel's team only (docs/standards/customer-billing.md). The API
 * passes the person's live session; the outreach worker passes the authority
 * their Send captured, re-admitted, so UOA rechecks that epoch online exactly
 * as it does for a request. Null when this deployment has no SMS runtime key.
 */
export const personSmsPrepaidAuthority = async (
  prisma: PrismaClient,
  input: {
    actor: AuthorizedActionContext
    teamId: string
    provider: SmsProviderContext
    assuranceResolver?: UoaAssuranceResolver
  },
): Promise<SmsPrepaidAuthority | null> => {
  const machine = createUoaSmsRuntime()
  if (!machine) return null
  const billing = createUoaSmsBilling(await createUoaBillingClient(prisma, input.actor,
    { assuranceResolver: input.assuranceResolver }), input.actor.tenant.organizationId)
  return { ...machine, reserve: async (binding) => {
    if (binding.teamId !== input.teamId) throw new SmsDomainError('PREPAID_SCOPE_CHANGED')
    const country = await smsDestinationCountry(input.provider, binding.to)
    try { await billing.reserve(binding, country) } catch (error) {
      if (error instanceof UoaBillingError && error.code === 'BILLING_SMS_INSUFFICIENT_CREDITS') {
        throw new SmsDomainError(error.code, 402)
      }
      throw error
    }
  } }
}
