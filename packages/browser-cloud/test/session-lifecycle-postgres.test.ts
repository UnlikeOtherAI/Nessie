import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { createLocalBrowserMembers } from './local-browser-members.js'

import type { BrowserbaseClient } from '../src/browserbase-client.js'
import {
  openCloudBrowserSession,
  reapExpiredCloudBrowserSessions,
  releaseCloudBrowserSession,
  releaseSessionsForRun,
  resolveConnectionForRun,
  type CloudBrowserDeps,
  type OpenSessionInput,
} from '../src/session-lifecycle.js'
import { loadSessionCapability, persistOriginGate } from '../src/session-capability.js'

/**
 * The claims here all cost money or correctness if they are wrong: a second
 * concurrent session on one context makes websites force logouts, a session
 * nobody releases bills until its own timeout, and a personal connection used
 * by an unattended run spends an individual's allowance on a schedule they
 * never asked for. Stubs cannot check any of them — the guarantees live in
 * partial unique indexes and an advisory lock.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const AUTH_SECRET = 'test-auth-secret'
const EMPTY_GATE = { authenticatedOrigins: [], touchedAuthenticated: false, currentUrl: null }

/** The capability arguments, for the tests that are about something else. */
const openSession = (
  deps: CloudBrowserDeps,
  input: Omit<OpenSessionInput, 'encryptionSecret' | 'originGate'>,
) =>
  openCloudBrowserSession(deps, {
    ...input,
    encryptionSecret: AUTH_SECRET,
    originGate: EMPTY_GATE,
  })

type Seed = {
  organizationId: string
  userId: string
  otherUserId: string
  agentId: string
  threadId: string
  runId: string
  cleanup: () => Promise<void>
}

const seedTeam = async (prisma: PrismaClient, label: string): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({
    data: { name: `${label} ${suffix}` },
  })
  const user = await prisma.user.create({
    data: { displayName: 'Owner', email: `owner-${suffix}@example.com` },
  })
  const otherUser = await prisma.user.create({
    data: { displayName: 'Colleague', email: `other-${suffix}@example.com` },
  })
  await createLocalBrowserMembers(prisma, [
    { organizationId: organization.id, userId: user.id, role: 'owner' },
    { organizationId: organization.id, userId: otherUser.id, role: 'member' },
  ])
  const project = await prisma.project.create({
    data: { name: `p-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: { name: `t-${suffix}`, projectId: project.id },
  })
  const channel = await prisma.channel.create({
    data: {
      label: `c-${suffix}`,
      // A standard channel is required to carry a slug.
      slug: `c-${suffix.slice(0, 8)}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({
    data: { channelId: channel.id, title: 'general' },
  })
  const agent = await prisma.agent.create({
    data: {
      name: `agent-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const run = await prisma.run.create({
    data: { agentId: agent.id, threadId: thread.id },
  })

  return {
    organizationId: organization.id,
    userId: user.id,
    otherUserId: otherUser.id,
    agentId: agent.id,
    threadId: thread.id,
    runId: run.id,
    // Scoped to this suite's own seed: a global cleanup would delete rows a
    // concurrently running suite is about to assert on.
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [user.id, otherUser.id] } } })
    },
  }
}

const fakeClient = (calls: string[]): BrowserbaseClient => ({
  createSession: async () => {
    const id = `bb-${randomUUID()}`
    calls.push(`create:${id}`)
    return { id, connectUrl: 'wss://connect.browserbase.com/x', status: 'RUNNING' }
  },
  endSession: async (sessionId) => {
    calls.push(`end:${sessionId}`)
  },
  liveView: async () => ({ debuggerFullscreenUrl: 'https://x.browserbase.com/v', pages: [] }),
})

const depsFor = (prisma: PrismaClient, calls: string[]): CloudBrowserDeps => ({
  prisma,
  resolveSecret: async () => 'bb-api-key',
  clientFactory: () => fakeClient(calls),
})

runDatabaseTest('a run cannot hold two cloud browsers at once', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, 'browser one-per-run')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await prisma.cloudBrowserConnection.create({
      data: {
        organizationId: seed.organizationId,
        scope: 'organization',
        projectId: 'proj',
        apiKeyRef: 'secret_browserbase_x',
        createdByUserId: seed.userId,
      },
    })

    const first = await openSession(deps, {
      organizationId: seed.organizationId,
      runId: seed.runId,
      threadId: seed.threadId,
      agentId: seed.agentId,
      requestedByUserId: seed.userId,
    })
    assert.ok(first.browserbaseSessionId)

    await assert.rejects(
      openSession(deps, {
        organizationId: seed.organizationId,
        runId: seed.runId,
        threadId: seed.threadId,
        agentId: seed.agentId,
        requestedByUserId: seed.userId,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_SESSION_ALREADY_OPEN',
    )
  } finally {
    await releaseSessionsForRun(deps, { runId: seed.runId, releasedBy: 'test' })
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('releasing a run tells the provider to stop the browser', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, 'browser release')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await prisma.cloudBrowserConnection.create({
      data: {
        organizationId: seed.organizationId,
        scope: 'organization',
        projectId: 'proj',
        apiKeyRef: 'secret_browserbase_x',
        createdByUserId: seed.userId,
      },
    })
    const opened = await openSession(deps, {
      organizationId: seed.organizationId,
      runId: seed.runId,
      threadId: seed.threadId,
      agentId: seed.agentId,
      requestedByUserId: seed.userId,
    })

    const released = await releaseSessionsForRun(deps, {
      runId: seed.runId,
      releasedBy: 'run_terminal',
    })

    assert.equal(released, 1)
    // Flipping the row is not enough: a browser nobody told Browserbase to
    // stop keeps billing until its own timeout.
    assert.ok(
      calls.includes(`end:${opened.browserbaseSessionId}`),
      'the provider must be told to stop the session',
    )
    const row = await prisma.cloudBrowserSession.findUnique({
      where: { id: opened.sessionId },
      select: { status: true, releasedBy: true, endedAt: true },
    })
    assert.equal(row?.status, 'released')
    assert.equal(row?.releasedBy, 'run_terminal')
    assert.ok(row?.endedAt)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('the reaper stops a session whose run crashed', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, 'browser reaper')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    const connection = await prisma.cloudBrowserConnection.create({
      data: {
        organizationId: seed.organizationId,
        scope: 'organization',
        projectId: 'proj',
        apiKeyRef: 'secret_browserbase_x',
        createdByUserId: seed.userId,
      },
    })
    // A live browser and its owner already past their TTL: what a crashed
    // worker leaves behind.
    const browser = await prisma.cloudBrowser.create({
      data: {
        sessionKind: 'private',
        organizationId: seed.organizationId,
        connectionId: connection.id,
        browserbaseSessionId: 'bb-stranded',
        status: 'active',
        expiresAt: new Date(Date.now() - 60_000),
      },
    })
    const stranded = await prisma.cloudBrowserSession.create({
      data: {
        sessionKind: 'private',
        organizationId: seed.organizationId,
        browserId: browser.id,
        runId: seed.runId,
        threadId: seed.threadId,
        agentId: seed.agentId,
        status: 'active',
        expiresAt: new Date(Date.now() - 60_000),
      },
    })

    const reaped = await reapExpiredCloudBrowserSessions(deps, { limit: 10 })

    assert.ok(reaped >= 1)
    assert.ok(calls.includes('end:bb-stranded'), 'the reaper must call the provider')
    const row = await prisma.cloudBrowserSession.findUnique({
      where: { id: stranded.id },
      select: { status: true, releasedBy: true },
    })
    assert.equal(row?.status, 'released')
    assert.equal(row?.releasedBy, 'reaper')
    assert.equal((await prisma.cloudBrowser.findUniqueOrThrow({ where: { id: browser.id } })).status, 'released')
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('an unattended run never spends an individual’s browser hours', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, 'browser scope')
  try {
    await prisma.cloudBrowserConnection.create({
      data: {
        organizationId: seed.organizationId,
        scope: 'user',
        userId: seed.userId,
        projectId: 'personal',
        apiKeyRef: 'secret_browserbase_personal',
        createdByUserId: seed.userId,
      },
    })

    // The owner's own run resolves their personal connection.
    const mine = await resolveConnectionForRun(prisma, {
      organizationId: seed.organizationId,
      requestedByUserId: seed.userId,
      teamId: null,
    })
    assert.equal(mine?.scope, 'user')

    // A colleague's run must not reach it.
    const theirs = await resolveConnectionForRun(prisma, {
      organizationId: seed.organizationId,
      requestedByUserId: seed.otherUserId,
      teamId: null,
    })
    assert.equal(theirs, null)

    // An unattended run has no requester at all, so nothing resolves.
    const unattended = await resolveConnectionForRun(prisma, {
      organizationId: seed.organizationId,
      requestedByUserId: null,
      teamId: null,
    })
    assert.equal(unattended, null)

    // Once the company subscribes, an unattended run has a shared account to
    // use — but the person who already had their own keeps it, because the
    // cascade takes the most specific account unless a level above locks it.
    await prisma.cloudBrowserConnection.create({
      data: {
        organizationId: seed.organizationId,
        scope: 'organization',
        projectId: 'company',
        apiKeyRef: 'secret_browserbase_company',
        createdByUserId: seed.userId,
      },
    })
    const nowUnattended = await resolveConnectionForRun(prisma, {
      organizationId: seed.organizationId,
      requestedByUserId: null,
      teamId: null,
    })
    assert.equal(nowUnattended?.scope, 'organization')

    const preferred = await resolveConnectionForRun(prisma, {
      organizationId: seed.organizationId,
      requestedByUserId: seed.userId,
      teamId: null,
    })
    assert.equal(preferred?.scope, 'user', 'the more specific account wins')

    // Locking `browser.connection` at the organisation is how an owner makes
    // the company account the one everybody uses.
    await prisma.scopedSetting.create({
      data: {
        key: 'browser.connection',
        locked: true,
        organizationId: seed.organizationId,
        scope: 'organization',
        updatedByUserId: seed.userId,
      },
    })
    const locked = await resolveConnectionForRun(prisma, {
      organizationId: seed.organizationId,
      requestedByUserId: seed.userId,
      teamId: null,
    })
    assert.equal(locked?.scope, 'organization')
    assert.equal(locked?.projectId, 'company')
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a needs_attention connection stops resolving for new runs', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, 'browser health')
  try {
    await prisma.cloudBrowserConnection.create({
      data: {
        organizationId: seed.organizationId,
        scope: 'organization',
        projectId: 'proj',
        apiKeyRef: 'secret_browserbase_x',
        createdByUserId: seed.userId,
        status: 'needs_attention',
        healthReason: 'auth_failed',
      },
    })

    const resolved = await resolveConnectionForRun(prisma, {
      organizationId: seed.organizationId,
      requestedByUserId: seed.userId,
      teamId: null,
    })

    // A dead key must stop the toolset advertising a browser, rather than
    // failing at the moment somebody actually needs one.
    assert.equal(resolved, null)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('an open session is re-attachable by a worker that did not open it', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, 'browser capability')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await prisma.cloudBrowserConnection.create({
      data: {
        organizationId: seed.organizationId,
        scope: 'organization',
        projectId: 'proj',
        apiKeyRef: 'secret_browserbase_x',
        createdByUserId: seed.userId,
      },
    })

    const opened = await openCloudBrowserSession(deps, {
      organizationId: seed.organizationId,
      runId: seed.runId,
      threadId: seed.threadId,
      agentId: seed.agentId,
      requestedByUserId: seed.userId,
      encryptionSecret: AUTH_SECRET,
      originGate: EMPTY_GATE,
    })

    const owner = await prisma.cloudBrowserSession.findUniqueOrThrow({
      where: { id: opened.sessionId },
      select: { status: true, originGate: true, browser: { select: { connectCapabilityCiphertext: true } } },
    })
    const stored = { ...owner, connectCapabilityCiphertext: owner.browser.connectCapabilityCiphertext }
    // Written in the same statement as `active`: a live session another worker
    // cannot reach is the whole defect (audit 8.1).
    assert.equal(stored.status, 'active')
    assert.ok(stored.connectCapabilityCiphertext, 'the connect capability must be stored')
    // Sealed, not stored: the row is a bearer capability if anyone can read it.
    assert.equal(
      stored.connectCapabilityCiphertext?.includes('connect.browserbase.com'),
      false,
      'the connect URL must never sit in the column as plaintext',
    )
    assert.deepEqual(stored.originGate, EMPTY_GATE)

    // What the second worker does: read the row, unseal, drive the same browser.
    const capability = await loadSessionCapability(prisma, {
      sessionId: opened.sessionId,
      encryptionSecret: AUTH_SECRET,
    })
    assert.equal(capability?.connectUrl, opened.connectUrl)

    // The gate travels with it, so the resumed run gates on what the first
    // worker learned from the browser's cookies.
    await persistOriginGate(prisma, {
      sessionId: opened.sessionId,
      originGate: {
        authenticatedOrigins: ['https://mail.example.com'],
        touchedAuthenticated: true,
        currentUrl: 'https://mail.example.com/inbox',
      },
    })
    const resumed = await loadSessionCapability(prisma, {
      sessionId: opened.sessionId,
      encryptionSecret: AUTH_SECRET,
    })
    assert.deepEqual(resumed?.originGate, {
      authenticatedOrigins: ['https://mail.example.com'],
      touchedAuthenticated: true,
      currentUrl: 'https://mail.example.com/inbox',
    })

    // A deployment whose auth secret has rotated cannot drive it, and says so
    // by returning nothing rather than by handing back a broken URL.
    assert.equal(
      await loadSessionCapability(prisma, {
        sessionId: opened.sessionId,
        encryptionSecret: 'a-different-auth-secret',
      }),
      null,
    )

    await releaseCloudBrowserSession(deps, {
      sessionId: opened.sessionId,
      releasedBy: 'test',
    })
    const left = await prisma.cloudBrowserSession.findUniqueOrThrow({
      where: { id: opened.sessionId },
      select: { status: true, originGate: true, browser: { select: { connectCapabilityCiphertext: true } } },
    })
    const released = { ...left, connectCapabilityCiphertext: left.browser.connectCapabilityCiphertext }
    // Cleared with the release claim, not at `released`: a sealed connect URL
    // outliving its session is a bearer token with nothing bounding it.
    assert.equal(released.status, 'released')
    assert.equal(released.connectCapabilityCiphertext, null)
    assert.equal(released.originGate, null)
    assert.equal(
      await loadSessionCapability(prisma, {
        sessionId: opened.sessionId,
        encryptionSecret: AUTH_SECRET,
      }),
      null,
      'a released session is drivable by nobody',
    )
  } finally {
    await releaseSessionsForRun(deps, { runId: seed.runId, releasedBy: 'test' })
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a deployment with no auth secret refuses before it spends money', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma, 'browser no secret')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await prisma.cloudBrowserConnection.create({
      data: {
        organizationId: seed.organizationId,
        scope: 'organization',
        projectId: 'proj',
        apiKeyRef: 'secret_browserbase_x',
        createdByUserId: seed.userId,
      },
    })

    await assert.rejects(
      openCloudBrowserSession(deps, {
        organizationId: seed.organizationId,
        runId: seed.runId,
        threadId: seed.threadId,
        agentId: seed.agentId,
        requestedByUserId: seed.userId,
        encryptionSecret: '',
        originGate: EMPTY_GATE,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_NO_CONNECTION',
    )
    // Before the row and before the remote create: a browser nobody can resume
    // must not have been paid for.
    assert.deepEqual(calls, [])
    assert.equal(
      await prisma.cloudBrowserSession.count({ where: { runId: seed.runId } }),
      0,
    )
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})
