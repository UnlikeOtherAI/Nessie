import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { FinanceBankHostedUrlSchema, FinanceBankSnapshotSchema } from '@nessie/schemas/finance-bank-connections'
import { bankPeriod, BankProviderError, type BankHttp, type FinanceBankProvider } from './provider.js'
import { providerId, saltEdgeClient, type SaltEdgeSettings } from './saltedge-client.js'
import { saltEdgeCustomer } from './saltedge-customer.js'

const customer = z.object({ customerId: providerId, installation: z.string() })
const pending = customer.extend({ nonce: z.string().uuid() })
const active = customer.extend({ connectionId: providerId })
const connection = z.object({
  id: providerId, customer_id: providerId, provider_name: z.string().min(1), status: z.string(),
  last_attempt: z.object({ custom_fields: z.object({ nessie_attempt: z.string().optional() }).nullish(),
    success_at: z.string().nullish(), fail_at: z.string().nullish() }).nullish() })
const account = z.object({
  id: providerId, connection_id: providerId, name: z.string(), balance: z.string().nullable(),
  currency_code: z.string(),
})
const transaction = z.object({ id: providerId, account_id: providerId, made_on: z.string().date(), amount: z.string(),
  currency_code: z.string(), description: z.string().nullish(), duplicated: z.boolean(), status: z.string() })

export function createSaltEdgeProvider(settings: SaltEdgeSettings, db: PrismaClient,
  transport: BankHttp = {}): FinanceBankProvider {
  const client = saltEdgeClient(settings, transport)
  const bound = <T extends { installation: string }>(value: T) => {
    if (value.installation !== client.installation) throw new BankProviderError('retry')
    return value
  }
  async function verify(token: string) {
    const key = bound(active.parse(JSON.parse(token)))
    const response = await client.call('GET', 'connections/' + key.connectionId, z.object({ data: connection }))
    if (response.data.id !== key.connectionId || response.data.customer_id !== key.customerId) throw new BankProviderError('retry')
    return { key, status: response.data.status }
  }
  return {
    id: 'saltedge', environment: settings.environment,
    async start(input) {
      if (!input.email) throw new BankProviderError('retry')
      const customerId = await saltEdgeCustomer(db, client, input.actorId, input.email)
      const nonce = randomUUID()
      const { start } = bankPeriod(new Date())
      const result = await client.call('POST', 'connections/connect', z.object({ data: z.object({
        customer_id: providerId, connect_url: FinanceBankHostedUrlSchema,
        expires_at: z.string().datetime({ offset: true }),
      }) }), { data: { customer_id: customerId, consent: { scopes: ['accounts', 'transactions'], from_date: start },
        attempt: { fetch_scopes: ['accounts', 'balance', 'transactions'], custom_fields: { nessie_attempt: nonce }, return_to: input.returnUrl },
        provider: { include_sandboxes: settings.environment === 'sandbox' }, return_connection_id: false } })
      if (result.data.customer_id !== customerId || new URL(result.data.connect_url).hostname !== 'www.saltedge.com') {
        throw new BankProviderError('retry')
      }
      return { link_token: JSON.stringify({ installation: client.installation, customerId, nonce }),
        hosted_link_url: result.data.connect_url, expiration: result.data.expires_at }
    },
    async result(token) {
      const key = bound(pending.parse(JSON.parse(token)))
      for await (const rows of client.pages('connections', connection, { customer_id: key.customerId })) {
        const match = rows.find(r => r.customer_id === key.customerId
          && r.last_attempt?.custom_fields?.nessie_attempt === key.nonce)
        if (!match) continue
        if (match.last_attempt?.fail_at) return { exited: true }
        if (match.status !== 'active' || !match.last_attempt?.success_at) return { exited: false }
        const proof = { installation: client.installation, customerId: key.customerId, connectionId: match.id }
        const item = { public_token: JSON.stringify(proof), institution: { name: match.provider_name } }
        return { exited: false, item }
      }
      return { exited: false }
    },
    async exchange(proof) { await verify(proof); return { access_token: proof } },
    async snapshot(proof, now = new Date()) {
      const { key, status } = await verify(proof)
      if (status !== 'active') throw new BankProviderError('reconnect')
      const query = { connection_id: key.connectionId }
      const accounts = new Map<string, z.infer<typeof account>>()
      for await (const group of client.pages('accounts', account, query)) {
        for (const row of group) if (row.connection_id === key.connectionId) accounts.set(row.id, row)
      }
      const { start, end } = bankPeriod(now)
      let recent: z.infer<typeof transaction>[] = []
      for await (const group of client.pages('transactions', transaction, { ...query, pending: 'false', duplicated: 'false' })) {
        recent.push(...group.filter(r => !r.duplicated && r.status === 'posted' && accounts.has(r.account_id)
          && r.made_on >= start && r.made_on <= end))
        recent = recent.sort((a, b) => b.made_on.localeCompare(a.made_on)
          || b.id.length - a.id.length || b.id.localeCompare(a.id)).slice(0, 100)
      }
      return FinanceBankSnapshotSchema.parse({ transactionsReady: true,
        accounts: [...accounts.values()].map(a => ({ name: a.name, mask: null, current: a.balance,
          currency: a.currency_code })),
        transactions: recent.map(r => ({ account: accounts.get(r.account_id)!.name, date: r.made_on, description: r.description ?? '',
          amount: r.amount, currency: r.currency_code, pending: false })),
      })
    },
    async disconnect(proof) {
      try {
        const { key } = await verify(proof)
        const result = await client.call('DELETE', 'connections/' + key.connectionId, z.object({
          data: z.object({ id: providerId, removed: z.literal(true) }),
        }))
        if (result.data.id !== key.connectionId) throw new BankProviderError('retry')
      } catch (error) { if (!(error instanceof BankProviderError && error.reason === 'removed')) throw error }
    },
  }
}
