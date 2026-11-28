import { z } from 'zod'

const id = z.string().uuid()
const money = z.string().regex(/^-?\d+(?:\.\d+)?$/)
const currency = z.string().min(1).max(16)
export const FinanceBankSnapshotSchema = z.object({
  accounts: z.array(z.object({
    name: z.string(), mask: z.string().nullable(), current: money.nullable(), currency: currency.nullable(),
  }).strict()),
  transactions: z.array(z.object({
    account: z.string(), date: z.string().date(), description: z.string(), amount: money,
    currency: currency.nullable(), pending: z.boolean(),
  }).strict()),
  transactionsReady: z.boolean(),
}).strict()
export type FinanceBankSnapshot = z.infer<typeof FinanceBankSnapshotSchema>
export const FinanceBankStatusSchema = z.enum(['pending', 'expired', 'exchanging', 'connected', 'disconnecting'])
export const FinanceBankProviderSchema = z.enum(['plaid', 'saltedge', 'finapi'])
export type FinanceBankProviderId = z.infer<typeof FinanceBankProviderSchema>
export const FinanceBankConnectionSchema = z.object({
  id, provider: FinanceBankProviderSchema, status: FinanceBankStatusSchema,
  institution: z.string().nullable(), own: z.boolean(),
  environment: z.enum(['sandbox', 'production']), refreshedAt: z.string().datetime().nullable(),
  snapshot: FinanceBankSnapshotSchema.nullable(),
}).strict()
export const FinanceBankSettingsSchema = z.object({
  organizationId: id, teamId: id, providers: z.array(z.object({
     id: FinanceBankProviderSchema, environment: z.enum(['sandbox', 'production']) }).strict()), canLink: z.boolean(), canDisconnect: z.boolean(),
  connections: z.array(FinanceBankConnectionSchema),
}).strict()
export const FinanceBankIdSchema = z.object({ id }).strict()
export const FinanceDirectoryBankIdSchema = z.string().regex(/^[1-9]\d{0,18}$/)
  .refine(value => value.length < 19 || value <= '9223372036854775807')
const country = z.string().regex(/^[A-Z]{2}$/)
export const FinanceBankLogoSchema = z.string().url().max(2048).refine(value => {
  const url = URL.canParse(value) ? new URL(value) : null
  return url?.origin === 'https://cdn.finapi.io' && !url.username && !url.password
})
export const FinanceBankDirectoryQuerySchema = z.object({
  country: country.optional(), search: z.string().trim().min(1).max(100).optional(),
  page: z.coerce.number().int().min(1).max(100000).optional(),
}).strict()
export type FinanceBankDirectoryQuery = z.infer<typeof FinanceBankDirectoryQuerySchema>
export const FinanceBankDirectorySchema = z.object({
  organizationId: id, teamId: id, countries: z.array(country),
  banks: z.array(z.object({ id: FinanceDirectoryBankIdSchema, name: z.string(), country: country.nullable(),
    logo: FinanceBankLogoSchema.nullable(), test: z.boolean() }).strict()), hasMore: z.boolean(),
}).strict()
// Without a bank ID this can only reopen the caller's existing pending consent.
export const FinanceBankStartSchema = z.object({ id, provider: z.literal('finapi'), bankId: FinanceDirectoryBankIdSchema.optional() }).strict()
export const FinanceBankHostedUrlSchema = z.string().url().refine(value => {
  const url = new URL(value)
  if (url.username || url.password) return false
  if (['https://webform-sandbox.finapi.io', 'https://webform-live.finapi.io'].includes(url.origin)) {
    const [root, wf, formId, ...extra] = url.pathname.split('/')
    return !root && wf === 'wf' && !extra.length && !url.hash && id.safeParse(formId).success
  }
  return (url.origin === 'https://secure.plaid.com' && url.pathname.startsWith('/hl/')) ||
    (url.origin === 'https://www.saltedge.com' && url.pathname === '/connect' && Boolean(url.searchParams.get('token')))
})
export const FinanceBankStartedSchema = z.object({ id, url: FinanceBankHostedUrlSchema }).strict()
export const FinanceBankActionResultSchema = z.object({
  id, status: z.enum(['pending', 'connected', 'disconnected']),
}).strict()
