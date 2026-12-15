import { z } from 'zod'
import { FinanceBankLogoSchema, FinanceDirectoryBankIdSchema, type FinanceBankDirectoryQuery } from '@nessie/schemas/finance-bank-connections'
import type { FinApiClient } from './finapi-client.js'
import { FinanceCashError } from '../finance-cash/values.js'
import type { BankEnvironment } from './provider.js'

const countryCode = z.string().regex(/^[A-Z]{2}$/)
const configuration = z.object({ availableBankGroups: z.array(countryCode) })
const image = z.object({ url: z.string() }).nullish()
const bank = z.object({
  id: FinanceDirectoryBankIdSchema, name: z.string().min(1), location: countryCode.nullish(), isTestBank: z.boolean(),
  icon: image, logo: image,
  interfaces: z.array(z.object({ bankingInterface: z.string(), isAisSupported: z.boolean() })),
})
const page = z.object({ banks: z.array(bank),
  paging: z.object({ page: z.coerce.number().int(), pageCount: z.coerce.number().int() }) })

export function finApiDirectory(client: FinApiClient, environment: BankEnvironment) {
  async function load(query: FinanceBankDirectoryQuery, bankId?: string) {
    const token = await client.authorize()
    const { availableBankGroups: countries } = await client.request('access', '/api/v2/clientConfiguration', configuration, { token })
    if (query.country && !countries.includes(query.country)) throw new FinanceCashError('invalid')
    const countriesOnly = !bankId && !query.search && !query.country && !query.page
    if (!countries.length || countriesOnly) return { countries, banks: [], hasMore: false }
    const params = new URLSearchParams({ supportedBankingInterfaces: 'XS2A', perPage: '25', page: String(query.page ?? 1) })
    params.set('location', query.country ?? countries.join(','))
    if (query.search) params.set('search', query.search)
    if (bankId) params.set('ids', bankId)
    if (environment === 'production') params.set('isTestBank', 'false')
    const result = await client.request('access', '/api/v2/banks?' + params, page, { token })
    const banks = result.banks.filter(b => (!bankId || b.id === bankId) && (!b.isTestBank || environment === 'sandbox')
      && b.interfaces.some(i => i.bankingInterface === 'XS2A' && i.isAisSupported))
      .map(b => ({ id: b.id, name: b.name, country: b.location ?? null, test: b.isTestBank,
        logo: [b.icon?.url, b.logo?.url].find(url => FinanceBankLogoSchema.safeParse(url).success) ?? null }))
    return { countries, banks, hasMore: result.paging.page < result.paging.pageCount }
  }
  async function select(id: string) {
    const result = await load({}, FinanceDirectoryBankIdSchema.parse(id))
    const selected = result.banks.find(b => b.id === id)
    if (!selected) throw new FinanceCashError('not_found')
    return selected
  }
  return { load, select }
}
