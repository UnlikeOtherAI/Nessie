import { openFundedTestBrowser as openCloudBrowserSession } from './browser-funding-fixture.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import type { BrowserbaseClient } from '../src/browserbase-client.js'
import {
  releaseCloudBrowser,
  type CloudBrowserDeps,
} from '../src/session-lifecycle.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const AUTH_SECRET = 'session-admission-failure-test-secret'
const EMPTY_GATE = { authenticatedOrigins: [], currentUrl: null, touchedAuthenticated: false }

type Seed = {
  agentId: string
  organizationId: string
  runId: string
  threadId: string
  userId: string
  cleanup: () => Promise<void>
}

const seed = async (prisma: PrismaClient, label: string): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `${label}-${suffix}` } })
  const user = await prisma.user.create({
    data: { displayName: 'Owner', email: `${label}-${suffix}@example.test` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `p-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: `c-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      slug: `c-${suffix.slice(0, 8)}`,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({
    data: { name: `a-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id } })
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      apiKeyRef: `secret_browserbase_${suffix.replaceAll('-', '')}`,
      createdByUserId: user.id,
      organizationId: null,
      scope: 'platform', projectId: randomUUID(),
    },
  })
  return {
    agentId: agent.id,
    organizationId: organization.id,
    runId: run.id,
    threadId: thread.id,
    userId: user.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.cloudBrowserConnection.delete({ where: { id: connection.id } })
      await prisma.user.delete({ where: { id: user.id } })
    },
  }
}

type ActivationFailure = 'throw' | 'zero'

/**
 * Inject failure only at the durable acknowledgement after Browserbase has
 * returned. The real database remains responsible for the session state and
 * the subsequent release, so this cannot accidentally mirror the code under
 * test in a fake Prisma implementation.
 */
const prismaWithActivationFailure = (prisma: PrismaClient, failure: ActivationFailure): PrismaClient => {
  let pending = true
  const guard = <T extends object>(delegate: T): T => new Proxy(delegate, {
    get(target, property) {
      const value = Reflect.get(target, property)
      if (property !== 'updateMany' || typeof value !== 'function') {
        return typeof value === 'function' ? value.bind(target) : value
      }
      return async (input: { data?: { status?: unknown }; where?: { status?: unknown } }) => {
        const activation = input.where?.status === 'allocating' && input.data?.status === 'active'
        if (pending && activation) {
          pending = false
          if (failure === 'throw') throw new Error('activation write unavailable')
          return { count: 0 }
        }
        return (value as (arg: unknown) => unknown).call(target, input)
      }
    },
  })
  // The browser's activation is written inside a transaction, so the guard
  // goes on the transaction's own client too.
  const guardClient = <T extends object>(client: T): T => new Proxy(client, {
    get(target, property) {
      if (property === 'cloudBrowser') return guard(Reflect.get(target, property) as object)
      if (property === '$transaction') {
        const transaction = Reflect.get(target, property) as (fn: unknown, options?: unknown) => unknown
        return (fn: unknown, options?: unknown) => typeof fn === 'function'
          ? transaction.call(target, (tx: object) => (fn as (tx: object) => unknown)(guardClient(tx)), options)
          : transaction.call(target, fn, options)
      }
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return guardClient(prisma)
}

const depsFor = (
  prisma: PrismaClient,
  browserbaseSessionId: string,
  calls: string[],
  failedStops = 0,
): CloudBrowserDeps => ({
  clientFactory: () => ({
    createSession: async () => {
      calls.push(`create:${browserbaseSessionId}`)
      return {
        connectUrl: 'wss://connect.browserbase.com/test',
        id: browserbaseSessionId,
        status: 'RUNNING',
      }
    },
    endSession: async (sessionId) => {
      calls.push(`end:${sessionId}`)
      if (failedStops > 0) {
        failedStops -= 1
        throw new Error('provider stop unavailable')
      }
    },
    liveView: async () => ({ debuggerFullscreenUrl: 'https://browserbase.com/test', pages: [] }),
  }) satisfies BrowserbaseClient,
  encryptionSecret: AUTH_SECRET,
  prisma,
  resolveSecret: async () => 'test-key',
})

for (const failure of ['throw', 'zero'] as const) {
  runDatabaseTest(`a post-create activation ${failure} stays blocking until the remote stop succeeds`, async () => {
    const prisma = new PrismaClient()
    const row = await seed(prisma, `browser-activation-${failure}`)
    const browserbaseSessionId = `bb-${randomUUID()}`
    const calls: string[] = []
    const failingDeps = depsFor(
      prismaWithActivationFailure(prisma, failure),
      browserbaseSessionId,
      calls,
      1,
    )
    const normalDeps = depsFor(prisma, browserbaseSessionId, calls)
    try {
      await assert.rejects(
        openCloudBrowserSession(failingDeps, {
          agentId: row.agentId,
          encryptionSecret: AUTH_SECRET,
          organizationId: row.organizationId,
          originGate: EMPTY_GATE,
          requestedByUserId: row.userId,
          runId: row.runId,
          teamId: null,
          threadId: row.threadId,
        }),
      )
      assert.deepEqual(calls, [`create:${browserbaseSessionId}`, `end:${browserbaseSessionId}`])

      // The owner never got in; the browser it was opening stays blocking.
      const owner = await prisma.cloudBrowserSession.findFirstOrThrow({
        where: { runId: row.runId },
        select: { browserId: true, status: true },
      })
      assert.equal(owner.status, 'failed')
      const stranded = await prisma.cloudBrowser.findUniqueOrThrow({
        where: { id: owner.browserId },
        select: { browserbaseSessionId: true, id: true, status: true },
      })
      assert.equal(stranded.status, 'unknown')
      assert.equal(stranded.browserbaseSessionId, browserbaseSessionId)

      assert.equal(
        await releaseCloudBrowser(normalDeps, { releasedBy: 'activation_write_failed', browserId: stranded.id }),
        true,
      )
      assert.equal(
        await releaseCloudBrowser(normalDeps, { releasedBy: 'duplicate_release', browserId: stranded.id }),
        false,
      )
      assert.deepEqual(calls, [
        `create:${browserbaseSessionId}`,
        `end:${browserbaseSessionId}`,
        `end:${browserbaseSessionId}`,
      ])
      assert.equal(
        (await prisma.cloudBrowser.findUniqueOrThrow({ where: { id: stranded.id } })).status,
        'released',
      )
    } finally {
      await row.cleanup()
      await prisma.$disconnect()
    }
  })
}
