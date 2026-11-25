import type { PrismaClient } from '@prisma/client'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { PhoneNumberType, type AuthorizedActionContext, type OutreachEstimate } from '@nessie/schemas'
import { smsDestinationCountry, type CommsSmsRuntime, type OutreachQuotePort } from '@nessie/team-admin'

import { createUoaBillingClient } from '../../uoa-billing-client.js'
import { createUoaSmsBilling } from '../../uoa-sms-billing.js'

/**
 * The SMS price of a batch (docs/standards/outreach.md → "One card"): the
 * provider names each number's country, as it does before every text is
 * reserved, and UOA rates one outbound segment per country, as the person
 * asking. The estimate is what the approver is told; the charge itself is
 * still reserved per message when it is sent. A price that cannot be had is
 * shown as "priced when sent", never guessed.
 */

const LOOKUPS_AT_ONCE = 8

const countriesOf = async (sms: CommsSmsRuntime, addresses: string[]): Promise<Map<string, string>> => {
  const queue = [...new Set(addresses)]
  const found = new Map<string, string>()
  const lookup = async () => {
    for (let address = queue.shift(); address !== undefined; address = queue.shift()) {
      found.set(address, await smsDestinationCountry(sms.provider, address))
    }
  }
  await Promise.all(Array.from({ length: Math.min(LOOKUPS_AT_ONCE, queue.length) }, lookup))
  return found
}

const unpriced = { byCountry: [], credits: null, currency: null }

export const createOutreachQuoter = (deps: {
  prisma: PrismaClient
  sms: CommsSmsRuntime | null
  assuranceResolver?: UoaAssuranceResolver
  logger: { warn: (bindings: unknown, message: string) => void }
}) => (actor: AuthorizedActionContext): OutreachQuotePort | undefined => {
  const sms = deps.sms
  if (!sms) return undefined
  return async ({ endpointId, recipients }) => {
    try {
      const billing = createUoaSmsBilling(await createUoaBillingClient(deps.prisma, actor,
        { assuranceResolver: deps.assuranceResolver }), actor.tenant.organizationId)
      const allocation = await deps.prisma.smsAllocation.findFirst({ where: {
        endpointId, endedAt: null, endpoint: { organizationId: actor.tenant.organizationId },
      }, select: { number: { select: { application: { select: { numberType: true } } } } } })
      const numberType = PhoneNumberType.parse(allocation?.number.application.numberType)
      const countries = await countriesOf(sms, recipients.map((recipient) => recipient.address))
      const groups = new Map<string, { address: string; recipients: number; segments: number }>()
      for (const recipient of recipients) {
        const country = countries.get(recipient.address)!
        const group = groups.get(country) ?? { address: recipient.address, recipients: 0, segments: 0 }
        group.recipients += 1
        group.segments += recipient.segments
        groups.set(country, group)
      }
      const byCountry: OutreachEstimate['byCountry'] = []
      const currencies = new Set<string>()
      for (const [country, group] of [...groups.entries()].sort(([left], [right]) => left.localeCompare(right))) {
        const quote = await billing.quote(country, 'outbound', group.address, undefined, numberType)
        currencies.add(quote.currency)
        byCountry.push({ country, credits: Number(quote.amount) * group.segments, recipients: group.recipients,
          segments: group.segments })
      }
      const [currency] = currencies
      return currencies.size === 1 && currency
        ? { byCountry, credits: byCountry.reduce((sum, entry) => sum + (entry.credits ?? 0), 0), currency }
        : { byCountry, credits: null, currency: null }
    } catch (error) {
      deps.logger.warn({ code: (error as { code?: unknown } | null)?.code ?? null },
        'Outreach SMS estimate unavailable')
      return unpriced
    }
  }
}
