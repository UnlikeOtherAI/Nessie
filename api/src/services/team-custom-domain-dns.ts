import { Resolver } from 'node:dns/promises'
import { isIP } from 'node:net'
import { parse } from 'tldts'

export const customHostname = (input: string, base: string): string | null => {
  const host = input.trim().toLowerCase().replace(/\.$/, '')
  if (host.length > 240 || isIP(host) || host === base || host.endsWith(`.${base}`)) return null
  if (!host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null
  const parsed = parse(host, { allowPrivateDomains: true })
  return parsed.isIcann && parsed.domain ? host : null
}

type Dns = {
  resolveTxt(name: string): Promise<string[][]>
  resolveCname(name: string): Promise<string[]>
  resolve4(name: string): Promise<string[]>
  resolve6(name: string): Promise<string[]>
}

const records = async <T>(lookup: Promise<T[]>): Promise<T[]> => {
  try {
    return await lookup
  } catch (error) {
    if (error instanceof Error && 'code' in error && ['ENODATA', 'ENOTFOUND'].includes(String(error.code))) return []
    throw error
  }
}

async function addresses(host: string, dns: Dns) {
  const [v4, v6] = await Promise.all([records(dns.resolve4(host)), records(dns.resolve6(host))])
  return [...v4, ...v6]
}

export const checkCustomDomainDns = async (
  hostname: string, target: string, challenge: string, dns: Dns = new Resolver({ timeout: 2500, tries: 2 }),
) => {
  const [txt, aliases] = await Promise.all([
    records(dns.resolveTxt(`_nessie.${hostname}`)), records(dns.resolveCname(hostname)),
  ])
  const ownership = txt.some(parts => parts.join('') === challenge)
  if (aliases.length) return { ownership, routing: aliases.every(name => name.toLowerCase().replace(/\.$/, '') === target) }
  // A flattened CNAME at the zone apex returns the edge addresses directly.
  const [actual, expected] = await Promise.all([addresses(hostname, dns), addresses(target, dns)])
  return { ownership, routing: actual.length > 0 && actual.every(ip => expected.includes(ip)) }
}
