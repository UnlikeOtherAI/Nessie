import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { revokeCapturedUoaCredentials } from '../src/uoa-revocation-credentials.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('source revocation silences its endpoints and personal grants while retaining unrelated access and receipts',
  async (t) => {
    const prisma = new PrismaClient()
    const subject = `revocation-person-${randomUUID()}`
    const user = await prisma.user.create({ data: { uoaSub: subject } })
    const orgs = await Promise.all([0, 1].map(() => prisma.organization.create({ data: {} })))
    const proofs = await Promise.all(orgs.map(org => prisma.uoaAssuranceCredential.create({ data: {
      id: randomUUID(), assuranceId: randomUUID(), clientDomain: 'revocation-fixture.example', organizationId: org.id,
      teamId: randomUUID(), subject, tokenVersion: 0, expiresAt: new Date(Date.now() + 60_000),
      ciphertext: 'unused', iv: 'unused', authTag: 'unused',
    } })))
    t.after(async () => {
      await prisma.localInferenceHost.deleteMany({ where: { organizationId: { in: orgs.map(org => org.id) } } })
      await prisma.executorPersonalInferenceDelegation.deleteMany({ where: { ownerUserId: user.id } })
      await prisma.organization.deleteMany({ where: { id: { in: orgs.map(org => org.id) } } })
      await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofs.map(proof => proof.id) } } })
      await prisma.user.delete({ where: { id: user.id } })
      await prisma.$disconnect()
    })
    const sources = proofs.map(proof => ({ subject, organizationId: proof.organizationId, teamId: proof.teamId,
      tokenVersion: proof.tokenVersion, assuranceCredentialId: proof.id }))
    const endpoints = await Promise.all(orgs.map(async (org, index) => {
      const device = await prisma.deviceToken.create({ data: { organizationId: org.id, userId: user.id,
        platform: 'android', token: randomUUID(), uoaIdentity: sources[index] } })
      const browser = await prisma.webPushSubscription.create({ data: { organizationId: org.id, userId: user.id,
        endpoint: `https://push.example/${randomUUID()}`, p256dh: 'unused', auth: 'unused', uoaIdentity: sources[index] } })
      const executor = await prisma.executor.create({ data: { organizationId: org.id, pairingOwnerUserId: user.id,
        scopeKind: 'private', label: 'Personal fixture', pairingUoaIdentity: sources[index] } })
      return { device, browser, executor }
    }))
    const shared = await prisma.executor.create({ data: { organizationId: orgs[0].id, pairingOwnerUserId: user.id,
      scopeKind: 'organization', label: 'Shared fixture', pairingUoaIdentity: sources[0] } })
    const personal = await prisma.executorPersonalInferenceDelegation.create({ data: {
      executorId: endpoints[0].executor.id, profileId: randomUUID(), organizationId: orgs[0].id,
      teamId: sources[0].teamId, ownerUserId: user.id, ownerSubject: subject, identityIssuer: 'https://auth.example',
      serverOrigin: 'https://nessie.example', publicKey: 'historical-key', publicKeyFingerprint: randomUUID(),
      parentConnectionEpoch: 1n, expiresAt: new Date(Date.now() + 60_000), uoaIdentity: sources[0],
    } })
    const now = new Date()
    await prisma.$transaction(tx => revokeCapturedUoaCredentials(tx, [proofs[0].id], now))
    const read = async (index: number) => ({
      device: await prisma.deviceToken.findUniqueOrThrow({ where: { id: endpoints[index].device.id } }),
      browser: await prisma.webPushSubscription.findUniqueOrThrow({ where: { id: endpoints[index].browser.id } }),
      executor: await prisma.executor.findUniqueOrThrow({ where: { id: endpoints[index].executor.id } }),
    })
    const revoked = await read(0), other = await read(1)
    assert.equal(revoked.device.inactiveAt?.getTime(), now.getTime())
    assert.equal(revoked.browser.inactiveAt?.getTime(), now.getTime())
    assert.equal(revoked.executor.status, 'pending_pairing')
    assert.equal(other.device.inactiveAt, null)
    assert.equal(other.browser.inactiveAt, null)
    assert.equal(other.executor.status, 'pending_pairing')
    assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: shared.id } })).status, 'pending_pairing')
    const retained = await prisma.executorPersonalInferenceDelegation.findUniqueOrThrow({ where: { id: personal.id } })
    assert.equal(retained.revokedAt?.getTime(), now.getTime())
    assert.equal(retained.receiptOnlyAt?.getTime(), now.getTime())
    assert.equal(retained.publicKey, 'historical-key')
  })
