import assert from 'node:assert/strict'
import { it } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { runDevT3Readiness } from '../../src/run/dev-t3-readiness.js'
import type { Fixture } from './dev-t3-readiness-checks.js'

// Expire the real tool's single timer from inside a pending read, without sleeping for 20 seconds.
export function readinessBudgetChecks(fixture: () => Fixture) {
  it('stops setup at a stalled entitlement check before reading registrations', async t => {
    const { prisma, setup, seed, readiness } = fixture()
    const turn = await setup()
    const timeout = new AbortController()
    t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
    const stalled = prisma.$extends({ query: {
      guestSetup: { count: async () => 0 },
      teamSectionRule: { findMany() {
        timeout.abort()
        return new Promise<never>(() => {})
      } },
      devEnvironment: { $allOperations() { throw new Error('Unexpected discovery') } },
    } }) as unknown as PrismaClient
    const calls: unknown[] = []
    await assert.rejects(readiness({ ...turn, prisma: stalled }, { projectId: seed.projectId }, calls),
      { state: 'unreachable' })
    assert.equal(timeout.signal.aborted, true)
    assert.deepEqual(calls, [])
  })

  it('marks capacity unknown and skips T3 when the machine read consumes the budget', async t => {
    const { prisma, seed, setup, grant, readiness, environmentId } = fixture()
    const turn = await setup()
    const timeout = new AbortController()
    t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
    const machine = await prisma.executor.create({ data: { organizationId: seed.organizationId,
      pairingOwnerUserId: seed.editorId, pairingTeamId: seed.teamId, label: 'Slow machine',
      scopeKind: 'organization', status: 'online', lastSeenAt: new Date(), profiles: ['workspace_sandbox'] } })
    const stalled = prisma.$extends({ query: { executor: { findMany() {
      timeout.abort()
      return new Promise<never>(() => {})
    } } } }) as unknown as PrismaClient
    await grant(true)
    try {
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
      const calls: unknown[] = []
      const result = await readiness({ ...turn, prisma: stalled }, { projectId: seed.projectId }, calls) as {
        environments: { state: string; capacity: unknown }[]
      }
      assert.equal(result.environments[0]!.state, 'unknown')
      assert.equal(result.environments[0]!.capacity, null)
      assert.deepEqual(calls, [])
    } finally {
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
      await grant(false)
    }
  })

  it('keeps the catalogue with unknown history when the launch query stalls', async t => {
    const { prisma, seed, setup, grant, readiness } = fixture()
    const turn = await setup()
    const timeout = new AbortController()
    const clock = t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
    const stalled = prisma.$extends({ query: { devThreadLink: { groupBy() {
      timeout.abort()
      return new Promise<never>(() => {})
    } } } }) as unknown as PrismaClient
    await grant(true)
    try {
      const result = await readiness({ ...turn, prisma: stalled }, { projectId: seed.projectId }, []) as {
        environments: { state: string; historyIncomplete: boolean
          choices: { models: { recordedLaunches: unknown }[] }[] }[]
      }
      assert.equal(clock.mock.callCount(), 1)
      const env = result.environments[0]!
      assert.equal(env.state, 'listed')
      assert.equal(env.historyIncomplete, true)
      assert.equal(env.choices[0]!.models[0]!.recordedLaunches, 'unknown')
    } finally { await grant(false) }
  })

  it('reports unknown at the catalogue cap but stops the tool at earlier run expiry', async t => {
    const { seed, setup, grant } = fixture()
    const turn = await setup()
    const args = { projectId: seed.projectId }
    let timeout = new AbortController()
    const durations: number[] = []
    t.mock.method(AbortSignal, 'timeout', (ms: number) => {
      durations.push(ms)
      return timeout.signal
    })
    const stall = () => {
      timeout.abort()
      return new Promise<never>(() => {})
    }
    await grant(true)
    try {
      const report = await runDevT3Readiness(turn, args, stall)
      assert.equal(JSON.parse(report.outputPreview!).environments[0].state, 'unknown')
      timeout = new AbortController()
      await assert.rejects(runDevT3Readiness({ ...turn, expiresBy: new Date(Date.now() + 5000) }, args, stall),
        { state: 'unreachable' })
      assert.equal(durations.length, 2)
      assert.ok(durations[0]! > 19_000 && durations[0]! <= 20_000)
      assert.ok(durations[1]! > 0 && durations[1]! <= 5000)
    } finally { await grant(false) }
  })
}
