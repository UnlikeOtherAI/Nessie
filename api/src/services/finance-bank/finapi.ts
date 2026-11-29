import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { FinanceBankHostedUrlSchema } from '@nessie/schemas/finance-bank-connections'
import { z } from 'zod'
import { finApiClient, finApiId, missingFinApiRecord, type FinApiSettings } from './finapi-client.js'
import { finApiDirectory } from './finapi-directory.js'
import { finApiCustomers } from './finapi-customer.js'
import { finApiSnapshot, readFinApiBank } from './finapi-snapshot.js'
import { BankProviderError, type BankHttp, type FinanceBankProvider } from './provider.js'

const owner = z.object({ userId: z.string().uuid(), teamId: z.string().uuid(),
  providerScope: z.string(), customerId: z.string().uuid() })
const pending = owner.extend({ formId: z.string().uuid(), bankId: finApiId.optional() })
const active = owner.extend({ connectionId: finApiId })
const form = z.object({ id: z.string().uuid(), type: z.literal('BANK_CONNECTION_IMPORT'),
  status: z.enum(['NOT_YET_OPENED', 'IN_PROGRESS', 'COMPLETED', 'COMPLETED_WITH_ERROR', 'EXPIRED', 'ABORTED', 'CANCELLED']),
  payload: z.object({ bankConnectionId: finApiId.nullish() }) })

export function createFinApiProvider(settings: FinApiSettings, db: PrismaClient, ring: EncryptionKeyRingInput,
  transport: BankHttp = {}): FinanceBankProvider {
  const client = finApiClient(settings, transport)
  const customers = finApiCustomers(db, ring, client)
  const directory = finApiDirectory(client, settings.environment)
  return {
    directory: directory.load, id: 'finapi', environment: settings.environment,
    async start(input) {
      if (!input.bankId) throw new BankProviderError('retry')
      const selected = await directory.select(input.bankId)
      const { token, ...key } = await customers.create(input.teamId, input.actorId)
      const created = await client.request('form', '/api/webForms/bankConnectionImport', form.extend({
        url: FinanceBankHostedUrlSchema, expiresAt: z.string().datetime({ offset: true }),
      }), { method: 'POST', token, body: { bank: { id: (JSON as typeof JSON & { rawJSON(value: string): unknown }).rawJSON(selected.id) },
        allowedInterfaces: ['XS2A'], maxDaysForDownload: 30, loadOwnerData: false,
        allowTestBank: settings.environment === 'sandbox' } })
      const url = new URL(created.url)
      if (url.origin !== client.formOrigin || url.pathname !== '/wf/' + created.id || url.search || url.hash) throw new BankProviderError('retry')
      for (const parameter of ['redirectUrl', 'errorRedirectUrl', 'abortRedirectUrl']) url.searchParams.set(parameter, input.returnUrl)
      return { institution: selected.name,
        link_token: JSON.stringify({ ...key, teamId: input.teamId, formId: created.id, bankId: selected.id }),
        hosted_link_url: url.href, expiration: created.expiresAt }
    },
    async result(link) {
      const { formId, bankId, ...key } = pending.parse(JSON.parse(link))
      const token = await customers.login(key)
      const result = await client.request('form', '/api/webForms/' + formId, form, { token })
      if (result.id !== formId) throw new BankProviderError('retry')
      if (result.status === 'NOT_YET_OPENED' || result.status === 'IN_PROGRESS') return { exited: false }
      if (result.status !== 'COMPLETED') return { exited: true }
      const connectionId = finApiId.parse(result.payload.bankConnectionId)
      const record = await readFinApiBank(client, token, connectionId)
      if (bankId && bankId !== record.bank.id) throw new BankProviderError('retry')
      return { exited: false, item: { institution: { name: record.bank.name },
        public_token: JSON.stringify({ ...key, connectionId }) } }
    },
    async exchange(proof) {
      const key = active.parse(JSON.parse(proof))
      await readFinApiBank(client, await customers.login(key), key.connectionId)
      return { access_token: proof }
    },
    async snapshot(proof, now = new Date()) {
      const key = active.parse(JSON.parse(proof))
      return finApiSnapshot(client, await customers.login(key), key.connectionId, now)
    },
    async disconnect(proof) {
      const key = active.parse(JSON.parse(proof))
      const token = await customers.login(key)
      try {
        await client.request('access', '/api/v2/bankConnections/' + key.connectionId, z.null(), { method: 'DELETE', token })
      } catch (error) { if (!missingFinApiRecord(error)) throw error }
    },
  }
}
