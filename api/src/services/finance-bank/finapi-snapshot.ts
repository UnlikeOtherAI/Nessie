import { z } from 'zod'
import { FinanceBankSnapshotSchema, type FinanceBankSnapshot } from '@nessie/schemas/finance-bank-connections'
import { finApiId, missingFinApiRecord, type FinApiClient } from './finapi-client.js'
import { bankPeriod, BankProviderError } from './provider.js'

const bank = z.object({
  id: finApiId, bank: z.object({ id: finApiId, name: z.string().min(1) }), accountIds: z.array(finApiId),
  updateStatus: z.enum(['IN_PROGRESS', 'READY']),
  interfaces: z.array(z.object({ bankingInterface: z.string(), userActionRequired: z.boolean(),
    aisConsent: z.object({ status: z.string(), expiresAt: z.string().datetime({ offset: true }).nullish() }).nullish(),
  })),
})
export async function readFinApiBank(client: FinApiClient, token: string, id: string) {
  try {
    const result = await client.request('access', '/api/v2/bankConnections/' + id, bank, { token })
    if (result.id !== id) throw new BankProviderError('retry')
    return result
  } catch (error) {
    if (missingFinApiRecord(error)) throw new BankProviderError('removed')
    throw error
  }
}

const account = z.object({ id: finApiId, bankConnectionId: finApiId, accountName: z.string().nullish(),
  product: z.string().nullish(), accountNumber: z.string(), balance: z.string().nullish(),
  accountCurrency: z.string().nullish() })
const activity = z.object({ id: finApiId, accountId: finApiId, bankBookingDate: z.string().date(), amount: z.string(),
  purpose: z.string().nullish(), counterpartName: z.string().nullish(), currency: z.string().nullish(),
  isAdjustingEntry: z.boolean(), isPotentialDuplicate: z.boolean() })

export async function finApiSnapshot(client: FinApiClient, token: string, connectionId: string, now: Date) {
  const connection = await readFinApiBank(client, token, connectionId)
  if (!connection.interfaces.some(i => i.bankingInterface === 'XS2A' && !i.userActionRequired
    && i.aisConsent?.status === 'PRESENT' && (!i.aisConsent.expiresAt || Date.parse(i.aisConsent.expiresAt) > now.getTime()))) {
    throw new BankProviderError('reconnect')
  }
  const allowed = new Set(connection.accountIds)
  const list = await client.request('access', '/api/v2/accounts?bankConnectionIds=' + connectionId,
    z.object({ accounts: z.array(account) }), { token })
  const accounts = new Map<string, FinanceBankSnapshot['accounts'][number]>()
  for (const row of list.accounts) {
    if (row.bankConnectionId !== connectionId || !allowed.has(row.id)) continue
    const mask = row.accountNumber.slice(-4)
    const name = row.accountName || row.product
    accounts.set(row.id, { name: name || '··' + mask, mask: name && mask ? mask : null,
      currency: row.accountCurrency ?? null, current: row.balance ?? null })
  }
  const { start, end } = bankPeriod(now)
  const transactionsReady = connection.updateStatus === 'READY'
  const transactions = []
  if (accounts.size && transactionsReady) {
    const params = new URLSearchParams({ accountIds: [...accounts.keys()].join(','), view: 'bankView',
      minBankBookingDate: start, maxBankBookingDate: end, isAdjustingEntry: 'false', isPotentialDuplicate: 'false',
      perPage: '100', order: 'bankBookingDate,desc' })
    const result = await client.request('access', '/api/v2/transactions?' + params, z.object({ transactions: z.array(activity) }), { token })
    const seen = new Set<string>()
    for (const row of result.transactions) {
      const source = accounts.get(row.accountId)
      if (!source || seen.has(row.id) || row.isAdjustingEntry || row.isPotentialDuplicate
        || row.bankBookingDate < start || row.bankBookingDate > end) continue
      seen.add(row.id)
      transactions.push({ account: source.name, date: row.bankBookingDate, description: row.purpose || row.counterpartName || '',
        amount: row.amount, currency: row.currency ?? source.currency, pending: false })
      if (transactions.length === 100) break
    }
  }
  return FinanceBankSnapshotSchema.parse({ accounts: [...accounts.values()], transactions, transactionsReady })
}
