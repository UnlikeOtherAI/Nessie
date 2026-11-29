import { pinnedFetch } from '@nessie/runtime/url-safety'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { FinanceBankHostedUrlSchema, FinanceBankSnapshotSchema } from '@nessie/schemas/finance-bank-connections'

import { BankProviderError, bankPeriod, parseBankResponse, type BankHttp, type FinanceBankProvider } from './provider.js'

const text = z.string().min(1)
const environment = z.enum(['sandbox', 'production'])
const config = z.object({ environment, clientId: text, secret: text })
type Config = z.infer<typeof config>
const money = z.string().regex(/^-?\d+(?:\.\d+)?$/)
const currencies = { iso_currency_code: z.string().nullable(), unofficial_currency_code: z.string().nullable() }
const account = z.object({ account_id: text, name: text, mask: z.string().nullable(),
  balances: z.object({ current: money.nullable(), ...currencies }) })
const transaction = z.object({ account_id: text, date: z.string().date(), name: z.string(),
  amount: money, pending: z.boolean(), ...currencies })
const itemResult = z.object({ public_token: text, institution: z.object({ name: text }) })
const session = z.object({ finished_at: z.string().nullish(),
  results: z.object({ item_add_results: z.array(itemResult).nullish() }).nullish() })

export function configuredBankProvider(env = process.env) {
  const parsed = config.safeParse({ environment: env.NESSIE_PLAID_ENVIRONMENT,
    clientId: env.NESSIE_PLAID_CLIENT_ID, secret: env.NESSIE_PLAID_SECRET })
  return parsed.success ? createBankProvider(parsed.data) : null
}

const units = (row: { iso_currency_code: string | null; unofficial_currency_code: string | null }) =>
  row.iso_currency_code ?? row.unofficial_currency_code
const bankSigned = (outflow: string) => /^-?0(?:\.0+)?$/.test(outflow) ? outflow.replace(/^-/, '')
  : outflow.startsWith('-') ? outflow.slice(1) : '-' + outflow

export function createBankProvider(settings: Config, transport: BankHttp = {}): FinanceBankProvider {
  const origin = settings.environment === 'production' ? 'https://production.plaid.com' : 'https://sandbox.plaid.com'
  async function post<T extends z.ZodTypeAny>(path: string, body: object, schema: T): Promise<z.output<T>> {
    const res = await pinnedFetch(origin + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', 'Plaid-Version': '2020-09-14', 'PLAID-CLIENT-ID': settings.clientId,
        'PLAID-SECRET': settings.secret }, body: JSON.stringify(body) }, transport)
    const data = parseBankResponse(await res.text())
    if (!res.ok) {
      const error = z.object({ error_code: z.string() }).safeParse(data)
      const code = error.success ? error.data.error_code : ''
      if (code === 'PRODUCT_NOT_READY') throw new BankProviderError('not_ready')
      if (code === 'ITEM_NOT_FOUND' || code === 'INVALID_ACCESS_TOKEN') throw new BankProviderError('removed')
      if (code === 'ITEM_LOGIN_REQUIRED' || code === 'USER_PERMISSION_REVOKED') throw new BankProviderError('reconnect')
      throw new BankProviderError('retry')
    }
    return schema.parse(data)
  }
  return {
    id: 'plaid', environment: settings.environment,
    start: ({ teamId, actorId, returnUrl }) =>
      post('/link/token/create', {
        client_name: 'Nessie', products: ['transactions'], country_codes: ['GB'], language: 'en',
        user: { client_user_id: createHash('sha256').update('finance-bank:' + teamId + ':' + actorId).digest('hex') },
        hosted_link: { completion_redirect_uri: returnUrl, is_mobile_app: false, url_lifetime_seconds: 1800 },
      }, z.object({ link_token: text, expiration: z.string().datetime({ offset: true }),
        hosted_link_url: FinanceBankHostedUrlSchema.refine(url => new URL(url).hostname === 'secure.plaid.com'),
      })),
    async result(linkToken: string) {
      const result = await post('/link/token/get', { link_token: linkToken }, z.object({ link_sessions: z.array(session).nullish() }))
      const completed = (result.link_sessions ?? []).flatMap(s => s.results?.item_add_results ?? [])
      if (completed.length > 1) throw new BankProviderError('retry')
      return { item: completed[0], exited: Boolean(result.link_sessions?.some(s => s.finished_at)) }
    },
    exchange: (token: string) => post('/item/public_token/exchange', { public_token: token },
      z.object({ access_token: text, item_id: text })),
    async disconnect(token: string) {
      try { await post('/item/remove', { access_token: token }, z.object({ request_id: text })) }
      catch (e) { if (!(e instanceof BankProviderError && e.reason === 'removed')) throw e }
    },
    async snapshot(token: string, now = new Date()) {
      const active = await post('/accounts/get', { access_token: token }, z.object({ accounts: z.array(account) }))
      const names = new Map(active.accounts.map(a => [a.account_id, a.name]))
      const { start, end } = bankPeriod(now)
      let transactionsReady = true
      let rows: z.infer<typeof transaction>[] = []
      try {
        const recent = await post('/transactions/get', { access_token: token, start_date: start,
          end_date: end, options: { count: 100, offset: 0 } }, z.object({ transactions: z.array(transaction) }))
        rows = recent.transactions
      } catch (error) {
        if (!(error instanceof BankProviderError && error.reason === 'not_ready')) throw error
        transactionsReady = false
      }
      return FinanceBankSnapshotSchema.parse({ transactionsReady,
        accounts: active.accounts.map(a => ({ name: a.name, mask: a.mask, current: a.balances.current,
          currency: units(a.balances) })),
        transactions: rows.filter(row => names.has(row.account_id)).map(row => ({ account: names.get(row.account_id),
          date: row.date, description: row.name, amount: bankSigned(row.amount),
          currency: units(row), pending: row.pending })),
      })
    },
  }
}
