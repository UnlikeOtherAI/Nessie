import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { BankProviderError } from './provider.js'
import { duplicatedCustomer, providerId, type SaltEdgeClient } from './saltedge-client.js'

const customer = z.object({ customer_id: providerId, email: z.string().email(), blocked_at: z.string().nullish() })
async function findOrCreate(client: SaltEdgeClient, email: string) {
  try {
    const response = await client.call('POST', 'customers', z.object({ data: customer }), { data: { email } })
    if (response.data.email.toLowerCase() !== email || response.data.blocked_at) throw new BankProviderError('retry')
    return response.data.customer_id
  } catch (error) { if (!duplicatedCustomer(error)) throw error }
  // A prior create may have succeeded even when its response was lost.
  const listing = customer.partial({ email: true }).extend({ identifier: z.string().nullish() })
  for await (const rows of client.pages('customers', listing)) {
    for (const row of rows) {
      if (row.blocked_at || (row.email ?? row.identifier)?.toLowerCase() !== email) continue
      const found = await client.call('GET', 'customers/' + row.customer_id, z.object({ data: customer }))
      const record = found.data
      if (!record.blocked_at && record.customer_id === row.customer_id && record.email.toLowerCase() === email) {
        return row.customer_id
      }
    }
  }
  throw new BankProviderError('retry')
}

export async function saltEdgeCustomer(db: PrismaClient, client: SaltEdgeClient, userId: string,
  readEmail: () => Promise<string>) {
  const key = { userId, providerScope: client.installation }
  const where = { providerScope_userId: key }
  const existing = await db.financeBankProviderCustomer.findUnique({ where })
  if (existing) return existing.customerId
  const email = z.string().email().parse(await readEmail()).toLowerCase()
  const customerId = await findOrCreate(client, email)
  // Both the local owner and the external customer have unique keys in this provider installation.
  await db.financeBankProviderCustomer.createMany({ data: { ...key, customerId }, skipDuplicates: true })
  const owner = await db.financeBankProviderCustomer.findUnique({ where })
  if (owner?.customerId !== customerId) throw new BankProviderError('retry')
  return customerId
}
