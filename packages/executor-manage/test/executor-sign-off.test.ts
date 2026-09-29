import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { ExecutorPairingClaimRequestSchema, ExecutorPairingStartRequestSchema } from '@nessie/schemas'
import {
  claimExecutorCodePairing, decideExecutorCodePairing, pollExecutorCodePairing, signOffExecutorPairing,
  startExecutorCodePairing, EXECUTOR_SIGNED_OFF_DETAIL,
  type PairingAudit, type PairingClaimAuthority, type PairingNames,
} from '../src/index.js'
import { canonicalExecutorPayload } from '../src/executor-canonical-json.js'

const signature = (key: KeyObject, domain: string, payload: unknown) =>
  sign(null, Buffer.from(canonicalExecutorPayload(domain, payload)), key).toString('base64url')

const machine = () => {
  const keys = generateKeyPairSync('ed25519')
  const descriptor = {
    protocolVersion: 1, revision: 1, profiles: ['workspace_sandbox'],
    platform: { architecture: 'arm64', os: 'macos', osMajorVersion: 26 },
    supervisor: 'desktop', sandboxBackend: 'none', operationKeys: ['file.list'],
    localPolicyDigest: `sha256:${'2'.repeat(64)}`,
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 1 },
  }
  const payload = {
    requestId: randomUUID(), timestamp: new Date().toISOString(), machineName: 'Sign-off test machine',
    machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'),
    descriptor: { descriptor, signature: signature(keys.privateKey, 'nessie.executor.descriptor.v1', descriptor) },
  }
  return { key: keys.privateKey, input: ExecutorPairingStartRequestSchema.parse({
    ...payload, signature: signature(keys.privateKey, 'nessie.executor.pairing.start.v1', payload),
  }) }
}

const signOff = (key: KeyObject, executorId: string, domain = 'nessie.executor.pairing.sign-off.v1') => {
  const payload = { executorId, timestamp: new Date().toISOString() }
  return { ...payload, signature: signature(key, domain, payload) }
}

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('a computer that removes its team signs off with its own key and reads as disconnected', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const secret = randomUUID()
  const events: string[] = []
  const audit: PairingAudit = async (_tx, event) => { events.push(event.action) }
  const authority: PairingClaimAuthority = {
    userId, projectIds: [], options: {
      organization: { id: organizationId, name: 'Sign-off organisation' }, teams: [], scopes: ['private'],
    },
  }
  const names: PairingNames = async () => ({ organization: authority.options.organization, team: null })
  const computer = machine()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Sign-off test' } })
    await prisma.user.create({ data: { id: userId, displayName: 'Sign-off tester', email: `${userId}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const started = await startExecutorCodePairing(prisma, secret, computer.input, audit)
    const { executorId } = await claimExecutorCodePairing(prisma, secret, ExecutorPairingClaimRequestSchema.parse({
      code: started.code, fingerprint: started.fingerprint, label: 'Laptop',
      scope: { kind: 'private', organizationId }, teamId: null,
    }), authority, audit)
    const pollPayload = { pairingId: started.pairingId, timestamp: new Date().toISOString() }
    const pending = await pollExecutorCodePairing(prisma, {
      ...pollPayload, signature: signature(computer.key, 'nessie.executor.pairing.poll.v1', pollPayload),
    }, names)
    const decision = { ...pollPayload, executorId, claimDigest: pending.claim!.claimDigest }
    await decideExecutorCodePairing(prisma, {
      ...decision, signature: signature(computer.key, 'nessie.executor.pairing.confirm.v1', decision),
    }, 'confirm', names, audit)
    const before = await prisma.executor.findUniqueOrThrow({ where: { id: executorId } })
    assert.equal(before.status, 'offline')

    // Another key, or this key under a different domain, proves nothing.
    await assert.rejects(signOffExecutorPairing(prisma, signOff(machine().key, executorId), audit), /proof is invalid/)
    await assert.rejects(signOffExecutorPairing(
      prisma, signOff(computer.key, executorId, 'nessie.executor.pairing.connection.v1'), audit,
    ), /proof is invalid/)
    assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: executorId } })).status, 'offline')

    // Two sign-offs at once (a retry racing a slow answer) revoke once.
    const signedOff = await Promise.all([
      signOffExecutorPairing(prisma, signOff(computer.key, executorId), audit),
      signOffExecutorPairing(prisma, signOff(computer.key, executorId), audit),
    ])
    assert.deepEqual(signedOff, [{ signedOff: true }, { signedOff: true }])
    const after = await prisma.executor.findUniqueOrThrow({ where: { id: executorId } })
    assert.equal(after.status, 'revoked')
    assert.equal(after.statusDetail, EXECUTOR_SIGNED_OFF_DETAIL)
    assert.equal(after.activeConnectionEpoch, before.activeConnectionEpoch + 1n)
    // A retry after a lost answer is not a second revocation.
    const retried = await signOffExecutorPairing(prisma, signOff(computer.key, executorId), audit)
    assert.deepEqual(retried, { signedOff: true })
    assert.equal(events.filter((event) => event === 'executor.pairing.signed_off').length, 1)
    assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: executorId } })).activeConnectionEpoch,
      after.activeConnectionEpoch)
  } finally {
    await prisma.executorPairingCode.deleteMany({ where: { id: computer.input.requestId } })
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId, userId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
