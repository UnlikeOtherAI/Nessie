import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { openSecret } from '@nessie/runtime'
import { FinanceBankHostedUrlSchema } from '@nessie/schemas/finance-bank-connections'
import { createFinApiProvider } from '../src/services/finance-bank/finapi.js'
import { finApiSettings } from '../src/services/finance-bank/finapi-client.js'
import { finApiCustomerPurpose } from '../src/services/finance-bank/finapi-customer.js'
import { BankProviderError } from '../src/services/finance-bank/provider.js'
import { ring } from './at-rest-secret-fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { finApiWire } from './finance-finapi-wire.fixture.js'

test('finAPI setup requires matching credentials and accepts only its hosted web forms', () => {
  assert.equal(finApiSettings({ NESSIE_FINAPI_ENVIRONMENT: 'sandbox', NESSIE_FINAPI_CLIENT_ID: 'demo' }), null)
  const id = randomUUID()
  assert.ok(FinanceBankHostedUrlSchema.safeParse('https://webform-live.finapi.io/wf/' + id).success)
  for (const url of ['https://webform-live.finapi.io.example/wf/' + id, 'https://webform-live.finapi.io/pay/' + id,
    'https://webform-live.finapi.io/wf/' + id + '#other', 'https://webform-live.finapi.io/wf/not-a-form']) {
    assert.equal(FinanceBankHostedUrlSchema.safeParse(url).success, false)
  }
})

test('finAPI isolates each team and person, verifies hosted consent and returns exact read-only data',
  { skip: !financeNamespaceDbAvailable }, async () => {
    const db = new PrismaClient()
    const { fetchImpl, state, users } = finApiWire()
    const provider = createFinApiProvider({ environment: 'sandbox', clientId: 'client', clientSecret: 'test' },
      db, ring, { fetchImpl, resolveHost: async () => ['93.184.216.34'] })
    const actorId = randomUUID()
    const teamId = randomUUID()
    const input = { actorId, teamId, bankId: '9223372036854775799', returnUrl: 'https://nessie.test/admin/finance?bankReturn=' + randomUUID(),
      email: async () => { throw new Error('finAPI has no need for a Nessie identity profile') } }
    try {
      const directory = await provider.directory!({ search: 'Test' })
      assert.deepEqual(directory, { countries: ['CZ', 'DE'], banks: [{ id: input.bankId, name: 'Test Bank', country: 'CZ',
        test: true, logo: 'https://cdn.finapi.io/bank.png' }], hasMore: true })
      await assert.rejects(provider.directory!({ country: 'GB' }))
      state.countries = []
      assert.deepEqual(await provider.directory!({ search: 'Test' }), { countries: [], banks: [], hasMore: false })
      await assert.rejects(provider.start(input))
      state.countries = ['CZ', 'DE']
      await assert.rejects(provider.start({ ...input, bankId: '8' }))
      const [first, second] = await Promise.all([provider.start(input), provider.start(input)])
      assert.equal(users.size, 1)
      assert.notEqual(first.link_token, second.link_token)
      const customerRows = await db.operationReceipt.findMany({
        where: { scopeKind: 'finance_bank_provider_customer', operationKey: actorId },
      })
      assert.equal(customerRows.length, 1)
      const row = customerRows[0]!
      const credential = (row.payload as { credential?: string } | null)?.credential ?? null
      assert.notEqual(credential, users.get(row.inputHash!))
      assert.equal(
        openSecret(ring, credential!, finApiCustomerPurpose({ providerScope: row.scopeId, userId: row.operationKey })),
        users.get(row.inputHash!),
      )
      const url = new URL(first.hosted_link_url)
      assert.equal(url.origin, 'https://webform-sandbox.finapi.io')
      for (const key of ['redirectUrl', 'errorRedirectUrl', 'abortRedirectUrl']) assert.equal(url.searchParams.get(key), input.returnUrl)
      await provider.start({ ...input, teamId: randomUUID() })
      assert.equal(users.size, 2)
      const key = JSON.parse(first.link_token)
      await assert.rejects(provider.result(JSON.stringify({ ...key, teamId: randomUUID() })), BankProviderError)
      assert.deepEqual(await provider.result(first.link_token), { exited: false })
      state.status = 'CANCELLED'
      assert.deepEqual(await provider.result(second.link_token), { exited: true })
      state.status = 'COMPLETED'
      state.wrongForm = true
      await assert.rejects(provider.result(first.link_token), BankProviderError)
      state.wrongForm = false
      state.wrongInstitution = true
      await assert.rejects(provider.result(first.link_token), BankProviderError)
      state.wrongInstitution = false
      const decision = await provider.result(first.link_token)
      assert.equal(decision.item?.institution.name, 'Test Bank')
      const proof = (await provider.exchange(decision.item!.public_token)).access_token
      const now = new Date('2026-11-28T09:00:00Z')
      const sample = await provider.snapshot(proof, now)
      assert.deepEqual(sample.accounts, [{ name: 'Everyday', mask: '1234', current: '9007199254740993.25', currency: 'CZK' }])
      assert.deepEqual(sample.transactions.map(r => [r.account, r.amount, r.currency]), [['Everyday', '-123.45', 'CZK']])
      state.withAccounts = false
      assert.deepEqual((await provider.snapshot(proof, now)).transactions, [])
      state.consent = false
      await assert.rejects(provider.snapshot(proof, now), (e: unknown) => e instanceof BankProviderError && e.reason === 'reconnect')
      state.wrongBank = true
      await assert.rejects(provider.exchange(proof), BankProviderError)
      state.formOrigin = 'https://webform-live.finapi.io'
      await assert.rejects(provider.start(input), BankProviderError)
      state.wrongBank = false
      await provider.disconnect(proof)
      await provider.disconnect(proof)
      assert.equal(state.deleted, 1)
    } finally {
      await db.operationReceipt.deleteMany({
        where: { scopeKind: 'finance_bank_provider_customer', operationKey: actorId },
      })
      await db.$disconnect()
    }
  })
