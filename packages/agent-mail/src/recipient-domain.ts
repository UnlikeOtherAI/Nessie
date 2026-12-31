import { Resolver } from 'node:dns/promises'
import type { MailUndeliverableDomain } from '@nessie/schemas'

import { addressDomain, normalizeOutboundAddress } from './address.js'

/**
 * Whether a domain can receive mail at all, asked before an email is accepted
 * so a mistyped address is refused while its sender is still there to correct
 * it. Only a definite answer refuses: a domain with no MX record still receives
 * at its own address (RFC 5321 5.1), and a lookup that failed says nothing.
 */

export type RecipientDomainDns = {
  resolveMx(domain: string): Promise<Array<{ exchange: string; priority: number }>>
  resolve4(domain: string): Promise<string[]>
  resolve6(domain: string): Promise<string[]>
}

/** A lookup nobody answered refuses nothing, and a person is waiting for all of them together. */
const LOOKUPS_WITHIN_MS = 2_000

/** Public DNS as this machine asks it now: each question reads the machine's own settings again. */
export const systemRecipientDomainDns = (): RecipientDomainDns => {
  const resolver = () => new Resolver({ timeout: LOOKUPS_WITHIN_MS, tries: 1 })
  return {
    resolveMx: (domain) => resolver().resolveMx(domain),
    resolve4: (domain) => resolver().resolve4(domain),
    resolve6: (domain) => resolver().resolve6(domain),
  }
}

/** Names that exist only inside a network; its own mail server knows them, public DNS does not. */
const PRIVATE_SUFFIXES = ['local', 'localdomain', 'internal', 'intranet', 'lan', 'corp', 'home', 'home.arpa', 'private']

const within = (domain: string, parent: string): boolean => domain === parent || domain.endsWith(`.${parent}`)

type Answer<T> = { records: T[] } | { absent: 'domain' | 'record' } | { failed: true }

const ask = async <T>(lookup: Promise<T[]>): Promise<Answer<T>> => {
  try {
    const records = await lookup
    return records.length > 0 ? { records } : { absent: 'record' }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOTFOUND') return { absent: 'domain' }
    if (code === 'ENODATA') return { absent: 'record' }
    return { failed: true }
  }
}

const domainProblem = async (
  domain: string, dns: RecipientDomainDns,
): Promise<MailUndeliverableDomain['problem'] | null> => {
  const mx = await ask(dns.resolveMx(domain))
  if ('failed' in mx) return null
  if ('records' in mx) {
    // RFC 7505: one MX record naming the root says the domain takes no mail.
    const nowhere = mx.records.length === 1 && ['', '.'].includes(mx.records[0]!.exchange.trim())
    return nowhere ? 'no_mail' : null
  }
  const [v4, v6] = await Promise.all([ask(dns.resolve4(domain)), ask(dns.resolve6(domain))])
  if (!('absent' in v4) || !('absent' in v6)) return null
  return [mx, v4, v6].every((answer) => answer.absent === 'domain') ? 'missing' : 'no_mail'
}

export const undeliverableRecipientDomains = async (
  recipients: readonly string[],
  input: { ownAddress: string; dns: RecipientDomainDns; withinMs?: number },
): Promise<MailUndeliverableDomain[]> => {
  const own = addressDomain(normalizeOutboundAddress(input.ownAddress) ?? '')
  const domains = [...new Set(recipients.flatMap((recipient) => {
    const domain = addressDomain(normalizeOutboundAddress(recipient) ?? '')
    if (!domain || PRIVATE_SUFFIXES.some((suffix) => within(domain, suffix))) return []
    // The sender's own server may route its company's domains by a table of its own.
    if (own && (within(domain, own) || within(own, domain))) return []
    return [domain]
  }))]
  if (domains.length === 0) return []
  let timer: NodeJS.Timeout | undefined
  // One deadline for every name server and record of every domain; whatever is still open then refuses nothing.
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), input.withinMs ?? LOOKUPS_WITHIN_MS)
  })
  try {
    const problems = await Promise.all(domains.map(async (domain) =>
      ({ domain, problem: await Promise.race([domainProblem(domain, input.dns), late]) })))
    return problems.flatMap(({ domain, problem }) => problem ? [{ domain, problem }] : [])
  } finally {
    clearTimeout(timer)
  }
}
