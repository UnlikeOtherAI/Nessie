import assert from 'node:assert/strict'
import test from 'node:test'

import { undeliverableRecipientDomains, type RecipientDomainDns } from '../src/recipient-domain.js'

const dnsError = (code: string) => Object.assign(new Error(code), { code })

type Zone = { mx?: string[] | string; a?: string[] | string; aaaa?: string[] | string }

/** A public DNS that knows only these domains. A text is the error it answers with. */
const dnsOf = (zones: Record<string, Zone>): RecipientDomainDns & { asked: string[] } => {
  const asked: string[] = []
  const answer = (domain: string, kind: keyof Zone): string[] => {
    asked.push(`${kind} ${domain}`)
    const zone = zones[domain]
    if (!zone) throw dnsError('ENOTFOUND')
    const records = zone[kind]
    if (typeof records === 'string') throw dnsError(records)
    if (!records) throw dnsError('ENODATA')
    return records
  }
  return {
    asked,
    resolveMx: async (domain) => answer(domain, 'mx').map((exchange, index) => ({ exchange, priority: index })),
    resolve4: async (domain) => answer(domain, 'a'),
    resolve6: async (domain) => answer(domain, 'aaaa'),
  }
}

const check = (recipients: string[], dns: RecipientDomainDns, ownAddress = 'me@sender.example') =>
  undeliverableRecipientDomains(recipients, { dns, ownAddress })

test('a domain that does not exist, or says it takes no mail, is refused by name', async () => {
  const dns = dnsOf({
    'mail.example': { mx: ['mx.mail.example'] },
    'parked.example': { mx: ['.'] },
    'empty.example': { mx: [''] },
    'website.example': {},
  })
  assert.deepEqual(await check(['a@mail.example', 'b@mispelt.example', 'c@parked.example', 'd@empty.example',
    'e@website.example', 'f@MISPELT.example'], dns), [
    { domain: 'mispelt.example', problem: 'missing' },
    { domain: 'parked.example', problem: 'no_mail' },
    { domain: 'empty.example', problem: 'no_mail' },
    { domain: 'website.example', problem: 'no_mail' },
  ])
})

test('a domain with no MX record still receives at its own address', async () => {
  const dns = dnsOf({ 'v4.example': { a: ['192.0.2.1'] }, 'v6.example': { aaaa: ['2001:db8::1'] } })
  assert.deepEqual(await check(['a@v4.example', 'b@v6.example'], dns), [])
})

test('a lookup nobody answered refuses nothing', async () => {
  const dns = dnsOf({
    'slow.example': { mx: 'ETIMEOUT' },
    'broken.example': { mx: 'ESERVFAIL' },
    'half.example': { a: 'ETIMEOUT' },
  })
  assert.deepEqual(await check(['a@slow.example', 'b@broken.example', 'c@half.example'], dns), [])
})

test('the sender’s own domain and names only a private network knows are left to their mail server', async () => {
  const dns = dnsOf({})
  assert.deepEqual(await check(['a@sender.example', 'b@staff.sender.example', 'c@office.local', 'd@mail.corp'], dns), [])
  assert.deepEqual(dns.asked, [])
})
