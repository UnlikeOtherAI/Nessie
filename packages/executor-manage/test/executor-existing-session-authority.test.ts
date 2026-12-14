import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'

import { canonicalExecutorPayload, readT3Computers, reportExecutorHeartbeat } from '../src/index.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('heartbeat reports existing private-owner authority without adding a session grant', async () => {
  for (const scope of ['private', 'project', 'organization'] as const) {
    const prisma = leaseTestPrisma()
    const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope })
    try {
      const { privateKey, publicKey } = generateKeyPairSync('ed25519')
      const machinePublicKey = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')
      const executor = await prisma.executor.update({
        where: { id: world.executorId }, data: { machinePublicKey }, select: { activeConnectionEpoch: true },
      })
      const payload = { connectionEpoch: executor.activeConnectionEpoch.toString(),
        executorId: world.executorId, observedAt: new Date().toISOString() }
      const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)),
        privateKey).toString('base64url')
      const answer = await reportExecutorHeartbeat(prisma, { ...payload, signature })
      assert.equal(answer.existingSessionsAllowed, scope === 'private')
      assert.equal(answer.t3Discovery, scope === 'private' ? true : undefined)
      const host = 'studio.t3coderelay.com'
      await assert.rejects(reportExecutorHeartbeat(prisma, { ...payload, signature, t3ConnectHost: host }),
        { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
      const at = new Date(Date.parse(payload.observedAt) + 1000)
      const report = async (when: Date, suggest: boolean) => {
        const data = { ...payload, observedAt: when.toISOString(), ...(suggest ? { t3ConnectHost: host } : {}) }
        const proof = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', data)),
          privateKey).toString('base64url')
        await reportExecutorHeartbeat(prisma, { ...data, signature: proof }, when)
      }
      const hosts = async (actor: typeof world.holderContext, now = at) =>
        (await readT3Computers(prisma, 'dev-machine-fixture-key', actor, now)).map(m => m.t3ConnectHost)
      await report(at, true)
      assert.deepEqual(await hosts(world.holderContext), scope === 'private' ? [host] : [])
      assert.deepEqual(await hosts(world.adminContext), [])
      assert.deepEqual(await hosts(world.holderContext, new Date(+at + 600_000)), [])
      await report(new Date(+at + 1000), false)
      await report(at, true)
      assert.deepEqual(await hosts(world.holderContext), [], 'a replay cannot restore a withdrawn hostname')
    } finally {
      try { await world.cleanup() } finally { await prisma.$disconnect() }
    }
  }
})
