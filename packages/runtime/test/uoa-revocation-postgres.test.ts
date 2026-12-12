import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { UoaRevocationEvent } from '@nessie/schemas'
import { receiveUoaRevocation } from '../src/uoa-revocation-receipts.js'
import { recheckUoaRevocationReceipt } from '../src/uoa-revocation-recheck.js'
import type { validateUoaAssurance } from '../src/uoa-assurance-validation.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const settingsFor = (sourceDomain: string) => ({ sourceDomain, authBaseUrl: 'https://auth.example',
  clientSecret: 'test-only', configUrl: 'https://nessie.example/config', kid: 'test-only', privateKeyPem: 'unused' })
const eventFor = (client_domain: string): UoaRevocationEvent => ({ id: randomUUID(), schema_version: 1, revision: 2,
  occurred_at: new Date().toISOString(), scope: 'connection', client_domain, org_id: 'org-a', connection_id: 'conn-a' })
const allowed = () => ({ status: 'allowed' as const, assuranceId: 'verified', expiresAt: new Date(Date.now() + 60_000),
  recheckBy: new Date(Date.now() + 30_000), policyGeneration: 2, method: 'sso' as const })

databaseTest('concurrent deliveries share one durable receipt and reject conflicting replay', async (t) => {
  const prisma = new PrismaClient()
  const domain = `receipt-${randomUUID()}.example`
  const event = eventFor(domain)
  t.after(async () => {
    await prisma.operationReceipt.deleteMany({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } })
    await prisma.$disconnect()
  })
  await Promise.all(Array.from({ length: 4 }, () => receiveUoaRevocation(prisma, domain, event)))
  assert.equal(await prisma.operationReceipt.count({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } }), 1)
  await assert.rejects(receiveUoaRevocation(prisma, domain, { ...event, connection_id: 'conn-other' }),
    { name: 'UoaRevocationConflictError' })
  await assert.rejects(receiveUoaRevocation(prisma, 'foreign.example', event), { name: 'UoaRevocationConflictError' })
  const stored = await prisma.operationReceipt.findFirstOrThrow({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } })
  assert.equal(stored.expiresAt, null)
  assert.deepEqual(stored.payload, event)
})

databaseTest('delayed connection events preserve new valid proof and other source scopes', async (t) => {
  const prisma = new PrismaClient()
  const domain = `recheck-${randomUUID()}.example`
  const rows = [
    { id: randomUUID(), organizationId: 'org-a', connectionId: 'conn-a', subject: 'old-person' },
    { id: randomUUID(), organizationId: 'org-a', connectionId: 'conn-a', subject: 'new-person' },
    { id: randomUUID(), organizationId: 'org-a', connectionId: 'conn-b', subject: 'other-source' },
    { id: randomUUID(), organizationId: 'org-b', connectionId: 'conn-a', subject: 'other-org' },
  ]
  t.after(async () => {
    await prisma.operationReceipt.deleteMany({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { clientDomain: domain } })
    await prisma.$disconnect()
  })
  await prisma.uoaAssuranceCredential.createMany({ data: rows.map((row) => ({ ...row,
    assuranceId: randomUUID(), clientDomain: domain, teamId: 'team-a', tokenVersion: 3,
    ciphertext: 'test', iv: 'test', authTag: 'test', expiresAt: new Date(Date.now() + 60_000),
  })) })
  const event = eventFor(domain)
  await receiveUoaRevocation(prisma, domain, event)
  const seen: string[] = []
  const validate: typeof validateUoaAssurance = async (_settings, identity) => {
    seen.push(identity.subject)
    return identity.subject === 'old-person' ? { status: 'denied', interactionRequired: false } : allowed()
  }
  assert.equal(await recheckUoaRevocationReceipt(prisma, settingsFor(domain), event.id, validate), 'applied')
  assert.deepEqual(seen.sort(), ['new-person', 'old-person'])
  const stored = await prisma.uoaAssuranceCredential.findMany({ where: { clientDomain: domain } })
  assert.deepEqual(stored.filter((row) => row.revokedAt).map((row) => row.subject), ['old-person'])
  seen.length = 0
  assert.equal(await recheckUoaRevocationReceipt(prisma, settingsFor(domain), event.id, validate), 'applied')
  assert.deepEqual(seen, [])
})

databaseTest('upstream outage retains pending receipt and resumes its bounded proof walk', async (t) => {
  const prisma = new PrismaClient()
  const domain = `retry-${randomUUID()}.example`
  t.after(async () => {
    await prisma.operationReceipt.deleteMany({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { clientDomain: domain } })
    await prisma.$disconnect()
  })
  await prisma.uoaAssuranceCredential.createMany({ data: Array.from({ length: 21 }, () => ({ id: randomUUID(),
    assuranceId: randomUUID(), clientDomain: domain, organizationId: 'org-a', connectionId: 'conn-a',
    subject: randomUUID(), teamId: 'team-a', tokenVersion: 3,
    ciphertext: 'test', iv: 'test', authTag: 'test', expiresAt: new Date(Date.now() + 60_000),
  })) })
  const event = eventFor(domain)
  await receiveUoaRevocation(prisma, domain, event)
  assert.equal(await recheckUoaRevocationReceipt(prisma, settingsFor(domain), event.id,
    async () => ({ status: 'unavailable' })), 'unavailable')
  let receipt = await prisma.operationReceipt.findFirstOrThrow({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } })
  assert.equal(receipt.status, null)
  assert.equal(receipt.expiresAt, null)
  let checks = 0
  const validate: typeof validateUoaAssurance = async () => { checks++; return allowed() }
  assert.equal(await recheckUoaRevocationReceipt(prisma, settingsFor(domain), event.id, validate), 'pending')
  assert.equal(checks, 20)
  receipt = await prisma.operationReceipt.findFirstOrThrow({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } })
  assert.ok(receipt.status)
  assert.equal(receipt.expiresAt, null)
  assert.equal(await recheckUoaRevocationReceipt(prisma, settingsFor(domain), event.id, validate), 'applied')
  assert.equal(checks, 21)
})
