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
export const FinanceBankProviderSchema = z.enum(['plaid', 'saltedge'])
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
export const FinanceBankStartSchema = z.object({ id, provider: FinanceBankProviderSchema }).strict()
export const FinanceBankHostedUrlSchema = z.string().url().refine(value => {
  const url = new URL(value)
  if (url.username || url.password) return false
  return (url.origin === 'https://secure.plaid.com' && url.pathname.startsWith('/hl/')) ||
    (url.origin === 'https://www.saltedge.com' && url.pathname === '/connect' && Boolean(url.searchParams.get('token')))
})
export const FinanceBankStartedSchema = z.object({ id, url: FinanceBankHostedUrlSchema }).strict()
export const FinanceBankActionResultSchema = z.object({
  id, status: z.enum(['pending', 'connected', 'disconnected']),
}).strict()
