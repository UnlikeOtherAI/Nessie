import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { BankProviderError } from './provider.js'
import { existingFinApiUser, type FinApiClient } from './finapi-client.js'

type Owner = { providerScope: string; userId: string }
type Customer = Owner & { customerId: string }
export const finApiCustomerPurpose = (row: Customer) =>
  'finance.bank.provider-user.' + createHash('sha256')
    .update(JSON.stringify([row.providerScope, row.userId, row.customerId])).digest('hex')

// The credential belongs to a random finAPI API user. Nessie sign-in stays with the identity provider.
export function finApiCustomers(db: PrismaClient, ring: EncryptionKeyRingInput, client: FinApiClient) {
  const lookup = (owner: Owner) => db.financeBankProviderCustomer.findUnique({ where: { providerScope_userId: owner } })
  const credentials = (row: (Customer & { credential: string | null }) | null) => {
    if (!row?.credential) throw new BankProviderError('retry')
    return { id: row.customerId, password: openSecret(ring, row.credential, finApiCustomerPurpose(row)) }
  }
  async function create(teamId: string, userId: string) {
    const owner = { providerScope: client.scope(teamId), userId }
    let row = await lookup(owner)
    if (!row) {
      const customer = { ...owner, customerId: randomUUID() }
      const credential = sealSecret(ring, 'aQ7!' + randomBytes(32).toString('base64url'), finApiCustomerPurpose(customer))
      await db.financeBankProviderCustomer.createMany({ data: { ...customer, credential }, skipDuplicates: true })
      row = await lookup(owner)
    }
    const user = credentials(row)
    const token = await client.authorize()
    try {
      const registered = await client.request('access', '/api/v2/users', z.object({ id: z.string() }), {
        method: 'POST', token, body: { ...user, isAutoUpdateEnabled: true },
      })
      if (registered.id !== user.id) throw new BankProviderError('retry')
    } catch (error) { if (!existingFinApiUser(error)) throw error }
    return { ...owner, customerId: user.id, token: await client.authorize(user) }
  }
  async function login(key: Customer & { teamId: string }) {
    if (client.scope(key.teamId) !== key.providerScope) throw new BankProviderError('retry')
    const row = await lookup({ providerScope: key.providerScope, userId: key.userId })
    if (row?.customerId !== key.customerId) throw new BankProviderError('retry')
    return client.authorize(credentials(row))
  }
  return { create, login }
}
