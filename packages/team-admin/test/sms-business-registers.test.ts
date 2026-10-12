import assert from 'node:assert/strict'
import test from 'node:test'
import { smsBusinessRegisters } from '../src/sms-business-registers.js'
import type { SmsProviderTransport } from '../src/sms-provider-request.js'

type Call = { url: string; authorization: string | null; redirectPolicy: string | undefined }
const transport = (answer: (url: string) => Response | Promise<Response>) => {
  const calls: Call[] = []
  const fetchImpl = (async (url: string, init?: RequestInit, options?: { redirectPolicy?: string }) => {
    calls.push({ url, authorization: new Headers(init?.headers).get('authorization'),
      redirectPolicy: options?.redirectPolicy })
    return answer(url)
  }) as unknown as SmsProviderTransport
  return { calls, fetchImpl }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
// A sample key for the injected transport; no live register is ever called from a test.
const sampleKey = 'sample-register-key'

const aresSubject = { ico: '00006947', obchodniJmeno: 'Ministerstvo financí', pravniForma: '325',
  sidlo: { kodStatu: 'CZ', nazevObce: 'Praha', nazevKraje: 'Hlavní město Praha', nazevUlice: 'Letenská', cisloDomovni: 525, cisloOrientacni: 15,
    psc: 11800, textovaAdresa: 'Letenská 525/15, Malá Strana, 11800 Praha 1' } }

test('ARES answers a Czech IČO, zero-padded, without a key', async () => {
  const { calls, fetchImpl } = transport(() => json(aresSubject))
  const match = await smsBusinessRegisters({ fetchImpl }).lookup('CZ', '6947')
  assert.equal(calls[0]?.url, 'https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/00006947')
  assert.equal(calls[0]?.authorization, null)
  assert.equal(calls[0]?.redirectPolicy, 'none')
  assert.deepEqual(match, { legalName: 'Ministerstvo financí', registrationNumber: '00006947', legalForm: null,
    address: { street: 'Letenská 525/15', city: 'Praha', region: 'Hlavní město Praha', postalCode: '118 00',
      country: 'CZ' } })
})

test('ARES is quiet for no match, a dissolved subject, an IČO that is not one and a failure', async () => {
  const notFound = transport(() => json({ kod: 'NENALEZENO' }, 404))
  assert.equal(await smsBusinessRegisters(notFound).lookup('CZ', '12345678'), null)
  const dissolved = transport(() => json({ ...aresSubject, datumZaniku: '2020-01-01' }))
  assert.equal(await smsBusinessRegisters(dissolved).lookup('CZ', '00006947'), null)
  const malformed = transport(() => json(aresSubject))
  assert.equal(await smsBusinessRegisters(malformed).lookup('CZ', 'CZ00006947'), null)
  assert.equal(malformed.calls.length, 0)
  const failing = transport(() => { throw new Error('network down') })
  assert.equal(await smsBusinessRegisters(failing).lookup('CZ', '00006947'), null)
  const other = transport(() => json({ ...aresSubject, ico: '99999999' }))
  assert.equal(await smsBusinessRegisters(other).lookup('CZ', '00006947'), null)
})

const company = { company_name: 'EXAMPLE TRADING LTD', company_number: '01234567', company_status: 'active', type: 'ltd',
  registered_office_address: { premises: '1', address_line_1: 'High Street', locality: 'London', region: 'Greater London',
    postal_code: 'EC1A 1AA', country: 'England' } }

test('Companies House answers an active UK company with the key as the Basic username', async () => {
  const { calls, fetchImpl } = transport(() => json(company))
  const match = await smsBusinessRegisters({ fetchImpl, companiesHouseApiKey: sampleKey }).lookup('GB', '1234567')
  assert.equal(calls[0]?.url, 'https://api.company-information.service.gov.uk/company/01234567')
  assert.equal(calls[0]?.authorization, 'Basic ' + Buffer.from(`${sampleKey}:`).toString('base64'))
  assert.equal(calls[0]?.redirectPolicy, 'none')
  assert.deepEqual(match, { legalName: 'EXAMPLE TRADING LTD', registrationNumber: '01234567', legalForm: 'company',
    address: { street: '1, High Street', city: 'London', region: 'Greater London', postalCode: 'EC1A 1AA',
      country: 'GB' } })
  const scottish = transport(() => json({ ...company, company_number: 'SC123456' }))
  assert.equal((await smsBusinessRegisters({ ...scottish, companiesHouseApiKey: sampleKey })
    .lookup('GB', 'sc123456'))?.registrationNumber, 'SC123456')
  assert.equal(scottish.calls[0]?.url, 'https://api.company-information.service.gov.uk/company/SC123456')
})

test('Companies House is never called without its key, and is quiet for a dissolved company', async () => {
  const unset = transport(() => json(company))
  assert.equal(await smsBusinessRegisters(unset).lookup('GB', '01234567'), null)
  assert.equal(await smsBusinessRegisters({ ...unset, companiesHouseApiKey: '  ' }).lookup('GB', '01234567'), null)
  assert.equal(unset.calls.length, 0)
  const dissolved = transport(() => json({ ...company, company_status: 'dissolved' }))
  assert.equal(await smsBusinessRegisters({ ...dissolved, companiesHouseApiKey: sampleKey })
    .lookup('GB', '01234567'), null)
  const refused = transport(() => json({ errors: [{ error: 'invalid-authorization-header' }] }, 401))
  assert.equal(await smsBusinessRegisters({ ...refused, companiesHouseApiKey: sampleKey })
    .lookup('GB', '01234567'), null)
})

test('a country without a register looks nothing up', async () => {
  const { calls, fetchImpl } = transport(() => json(company))
  const registers = smsBusinessRegisters({ fetchImpl, companiesHouseApiKey: sampleKey })
  assert.equal(await registers.lookup('DE', 'HRB 12345'), null)
  assert.equal(await registers.lookup('constructor', '1'), null)
  assert.equal(await registers.lookup('CZ', '   '), null)
  assert.equal(calls.length, 0)
})

test('the legal form is coarsened to what an application asks, and another form names none', async () => {
  const form = async (country: string, body: unknown) => (await smsBusinessRegisters({ ...transport(() => json(body)),
    companiesHouseApiKey: sampleKey }).lookup(country, country === 'CZ' ? '00006947' : '01234567'))?.legalForm
  assert.equal(await form('CZ', { ...aresSubject, pravniForma: '112' }), 'company')
  assert.equal(await form('CZ', { ...aresSubject, pravniForma: '121' }), 'company')
  assert.equal(await form('CZ', { ...aresSubject, pravniForma: '111' }), 'partnership')
  assert.equal(await form('CZ', { ...aresSubject, pravniForma: '101' }), 'sole_trader')
  assert.equal(await form('CZ', { ...aresSubject, pravniForma: '205' }), null)
  assert.equal(await form('GB', { ...company, type: 'llp' }), 'partnership')
  assert.equal(await form('GB', { ...company, type: 'plc' }), 'company')
  assert.equal(await form('GB', { ...company, type: 'charitable-incorporated-organisation' }), null)
})
