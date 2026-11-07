import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'

import {
  canonicalExecutorPayload,
  type ExecutorCodingSessionSummary, type ExecutorSessionRequest, type ExecutorSessionViewExchange, type WsScope,
} from '@nessie/schemas'

import { exchangeExecutorSessionViews, publishExecutorSessionChanges, type ExecutorSessionTransition } from '../src/index.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

/**
 * A private computer paired by its holder, signing its own session reports
 * as the daemon does, for the live-session suites
 * (docs/executor-protocol/live-sessions.md).
 */
export const dbTest = process.env.DATABASE_URL ? test : test.skip
export const secret = 'live-sessions-test-only'
export const managedOwner = `sha256:${'a'.repeat(64)}`

export const liveWorld = async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const keys = generateKeyPairSync('ed25519')
  const teamId = world.holderContext.tenant.teamId!
  await prisma.teamMember.create({ data: { teamId, userId: world.holderId } })
  await prisma.executor.update({ where: { id: world.executorId }, data: {
    machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    activeConnectionEpoch: 1,
  } })
  const published: Array<{ scopes: WsScope[]; data: unknown }> = []
  const transport = { publishWs: async (scopes: WsScope[], input: { event: string; data: unknown }) => {
    assert.equal(input.event, 'executor.session.changed')
    published.push({ scopes, data: input.data })
    return {} as never
  } }
  let clock = Date.now()
  /** A signed report, each a second after the last, published as the API route does. */
  const exchange = async (extra: Partial<ExecutorSessionViewExchange> = {}) => {
    clock += 1_000
    const at = new Date(clock)
    const payload = { executorId: world.executorId, connectionEpoch: '1', observedAt: at.toISOString(),
      frames: [], conversationVersion: 1 as const, ...extra }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.session_view.v1', payload)),
      keys.privateKey).toString('base64url')
    return exchangeExecutorSessionViews(prisma, secret, { ...payload, signature }, at, undefined, {
      onSessionChanges: (changes: ExecutorSessionTransition[]) =>
        publishExecutorSessionChanges(prisma, transport, changes),
    })
  }
  const summary = (sessionId: string, status: ExecutorCodingSessionSummary['status'],
    extra: Partial<ExecutorCodingSessionSummary> = {}): ExecutorCodingSessionSummary => ({
    sessionId, ownerKey: managedOwner, title: 'Fix the build', agent: 'codex', root: 'work', status,
    updatedAt: new Date(clock + 1_000).toISOString(), ...extra,
  })
  const alerts = () => prisma.userAlert.findMany({
    where: { executorId: world.executorId, kind: 'executor_session' }, orderBy: { createdAt: 'asc' },
  })
  const cleanup = async () => {
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `executor-session:${world.executorId}` } } })
    await world.cleanup()
    await prisma.$disconnect()
  }
  return { prisma, world, teamId, published, exchange, summary, alerts, cleanup, now: () => new Date(clock) }
}

export const pending = (since: string, extra: Partial<{ count: number; answerable: boolean }> = {}) => ({
  kind: 'approval' as const, count: 1, answerable: true, since, ...extra,
})

export const request = (id: string, extra: Partial<ExecutorSessionRequest>): ExecutorSessionRequest => ({
  id, kind: 'command', status: 'pending', answerable: true, openedAt: new Date().toISOString(),
  title: 'Run pnpm test', ...extra,
})
