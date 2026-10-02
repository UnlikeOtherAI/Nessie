import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  BROWSER_ACT_TOOL_ID,
  BROWSER_OBSERVE_TOOL_ID,
  BROWSER_OPEN_TOOL_ID,
} from '@nessie/runtime'

import type { BrowserbaseClient } from '../src/browserbase-client.js'
import {
  activatePersonalBrowserAccessGrant,
  adoptPersonalBrowserAccessGrant,
  hasPendingPersonalBrowserAccess,
  revokePersonalBrowserAccessGrant,
  validatePersonalBrowserAccess,
} from '../src/personal-access-grant.js'
import { claimSessionControl } from '../src/session-control.js'
import { cloudBrowserSettings } from '../src/session-lifecycle.js'
import type { CloudBrowserDeps } from '../src/session-lifecycle.js'

import { createGrant, createLongGrant, seedPrivateHome } from './personal-access-grant-fixture.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const AUTH_SECRET = 'personal-access-grant-test-secret'
const depsFor = (
  prisma: PrismaClient,
  ended: string[],
  beforeCreate?: () => Promise<void>,
): CloudBrowserDeps => ({
  clientFactory: () => ({
    createSession: async () => {
      await beforeCreate?.()
      return {
        connectUrl: 'wss://connect.browserbase.com/personal-grant',
        id: `bb-${randomUUID()}`,
        status: 'RUNNING',
      }
    },
    endSession: async (sessionId) => { ended.push(sessionId) },
    liveView: async () => ({ debuggerFullscreenUrl: 'https://browserbase.example.test', pages: [] }),
  }) satisfies BrowserbaseClient,
  encryptionSecret: AUTH_SECRET,
  prisma,
  resolveSecret: async () => 'browserbase-key',
})

runDatabaseTest('a fresh personal connection activates a no-context private grant', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  try {
    const grant = await createGrant(prisma, seed)
    const activated = await activatePersonalBrowserAccessGrant(depsFor(prisma, ended), {
      grantId: grant.grantId,
      userId: seed.userId,
    })
    const recovered = await activatePersonalBrowserAccessGrant(depsFor(prisma, ended), {
      grantId: grant.grantId,
      userId: seed.userId,
    })
    const session = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: activated.sessionId } })

    assert.equal(recovered.sessionId, activated.sessionId)
    assert.equal(session.agentBrowserId, null)
    assert.equal(session.interactionTransport, 'mediated')
    assert.equal(activated.initialOrigin, 'https://app.example.test')
    assert.equal(await prisma.agentBrowser.count({ where: { organizationId: seed.organizationId } }), 0)
    assert.equal(ended.length, 0)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a temporary grant honors its deadline beyond the resume idle window', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  try {
    const grant = await createLongGrant(prisma, seed)
    const activated = await activatePersonalBrowserAccessGrant(depsFor(prisma, ended), {
      grantId: grant.grantId,
      userId: seed.userId,
    })
    const session = await prisma.cloudBrowserSession.findUniqueOrThrow({
      where: { id: activated.sessionId },
      select: { expiresAt: true, startedAt: true },
    })

    assert.equal(activated.expiresAt.getTime(), grant.expiresAt.getTime())
    assert.equal(session.expiresAt.getTime(), grant.expiresAt.getTime())
    const settings = cloudBrowserSettings()
    if (settings.ttlMs > settings.resumeIdleMs) {
      assert.ok(
        session.expiresAt.getTime() - session.startedAt.getTime() > settings.resumeIdleMs,
        'a temporary grant cannot be shortened to the ordinary resume idle window',
      )
    }
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('only the canonical private home owner can take temporary browser control', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  try {
    const grant = await createGrant(prisma, seed)
    const activated = await activatePersonalBrowserAccessGrant(depsFor(prisma, ended), {
      grantId: grant.grantId,
      userId: seed.userId,
    })

    assert.equal(await claimSessionControl(prisma, {
      sessionId: activated.sessionId,
      userId: seed.userId,
    }), true)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a run that terminalizes during provider allocation cannot activate its grant', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  let allowCreate: (() => void) | undefined
  let startedCreate: (() => void) | undefined
  const createAllowed = new Promise<void>((resolve) => { allowCreate = resolve })
  const createStarted = new Promise<void>((resolve) => { startedCreate = resolve })
  const deps: CloudBrowserDeps = {
    ...depsFor(prisma, ended),
    clientFactory: () => ({
      createSession: async () => {
        startedCreate?.()
        await createAllowed
        return {
          connectUrl: 'wss://connect.browserbase.com/personal-grant',
          id: `bb-${randomUUID()}`,
          status: 'RUNNING',
        }
      },
      endSession: async (sessionId) => { ended.push(sessionId) },
      liveView: async () => ({ debuggerFullscreenUrl: 'https://browserbase.example.test', pages: [] }),
    }),
  }
  try {
    const grant = await createGrant(prisma, seed)
    const activation = activatePersonalBrowserAccessGrant(deps, {
      grantId: grant.grantId,
      userId: seed.userId,
    })
    await createStarted
    await prisma.run.update({ where: { id: seed.runId }, data: { status: 'cancelled' } })
    allowCreate?.()

    await assert.rejects(() => activation)
    const stored = await prisma.browserPersonalAccessGrant.findUniqueOrThrow({
      where: { id: grant.grantId },
      select: { sessionId: true, status: true },
    })
    assert.equal(stored.status, 'pending')
    assert.equal(stored.sessionId, null)
    assert.equal(ended.length, 1)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a revoked grant cannot fall back to a durable browser in its run', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  try {
    const grant = await createGrant(prisma, seed)
    await revokePersonalBrowserAccessGrant(depsFor(prisma, ended), {
      grantId: grant.grantId,
      releasedBy: 'test',
    })

    assert.equal(await hasPendingPersonalBrowserAccess(prisma, seed), true)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('an active grant fails closed after its owner loses membership', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  try {
    const grant = await createGrant(prisma, seed)
    const activated = await activatePersonalBrowserAccessGrant(depsFor(prisma, ended), {
      grantId: grant.grantId,
      userId: seed.userId,
    })
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: seed.organizationId, userId: seed.userId } },
      data: { deactivatedAt: new Date() },
    })

    await assert.rejects(() => validatePersonalBrowserAccess(prisma, {
      agentId: seed.agentId,
      runId: seed.runId,
      sessionId: activated.sessionId,
      threadId: seed.threadId,
      toolId: BROWSER_OBSERVE_TOOL_ID,
    }))
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})


runDatabaseTest('only one concurrent activation links a grant and releases the losing session', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  let release: (() => void) | undefined
  let opened = 0
  let timedOut = false
  const bothOpening = new Promise<void>((resolve) => { release = resolve })
  const timeout = setTimeout(() => {
    timedOut = true
    release?.()
  }, 10_000)
  const deps = depsFor(prisma, ended, async () => {
    opened += 1
    if (opened === 2) release?.()
    // Both requests must have read "pending" before either can link its session.
    await bothOpening
  })
  try {
    const grant = await createGrant(prisma, seed)
    const results = await Promise.allSettled([
      activatePersonalBrowserAccessGrant(deps, { grantId: grant.grantId, userId: seed.userId }),
      activatePersonalBrowserAccessGrant(deps, { grantId: grant.grantId, userId: seed.userId }),
    ])
    assert.equal(timedOut, false, 'both provider opens must reach the barrier before its timeout')
    assert.equal(opened, 2, 'the fixture did not exercise two overlapping provider opens')
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1)
    const active = await prisma.browserPersonalAccessGrant.findUniqueOrThrow({
      where: { id: grant.grantId }, select: { sessionId: true, status: true },
    })
    assert.equal(active.status, 'active')
    assert.ok(active.sessionId)
    assert.equal(ended.length, 1)
  } finally {
    clearTimeout(timeout)
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('adoption rejects a terminal or unrelated successor run', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  try {
    const grant = await createGrant(prisma, seed)
    const activated = await activatePersonalBrowserAccessGrant(depsFor(prisma, ended), {
      grantId: grant.grantId,
      userId: seed.userId,
    })
    const successor = await prisma.run.create({
      data: {
        agentId: seed.agentId,
        continuationOfRunId: seed.runId,
        status: 'cancelled',
        threadId: seed.threadId,
      },
    })
    assert.equal(await prisma.$transaction((tx) => adoptPersonalBrowserAccessGrant(tx, {
      expectedOriginalRunId: seed.runId,
      grantId: grant.grantId,
      runId: successor.id,
      threadId: seed.threadId,
      userId: seed.userId,
    })), null)
    const session = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: activated.sessionId } })
    assert.equal(session.runId, null)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('only one concurrent adoption attaches the human session to its waiting run', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  try {
    const grant = await createGrant(prisma, seed)
    const activated = await activatePersonalBrowserAccessGrant(depsFor(prisma, ended), {
      grantId: grant.grantId,
      userId: seed.userId,
    })
    const successor = await prisma.run.create({
      data: {
        agentId: seed.agentId,
        continuationOfRunId: seed.runId,
        threadId: seed.threadId,
      },
    })
    const adopted = await Promise.all([
      prisma.$transaction((tx) => adoptPersonalBrowserAccessGrant(tx, {
        expectedOriginalRunId: seed.runId,
        grantId: grant.grantId,
        runId: successor.id,
        threadId: seed.threadId,
        userId: seed.userId,
      })),
      prisma.$transaction((tx) => adoptPersonalBrowserAccessGrant(tx, {
        expectedOriginalRunId: seed.runId,
        grantId: grant.grantId,
        runId: successor.id,
        threadId: seed.threadId,
        userId: seed.userId,
      })),
    ])
    assert.equal(adopted.filter((result) => result?.sessionId === activated.sessionId).length, 1)
    assert.equal(adopted.filter((result) => result === null).length, 1)
    const session = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: activated.sessionId } })
    assert.equal(session.runId, successor.id)
    const movedGrant = await prisma.browserPersonalAccessGrant.findUniqueOrThrow({
      where: { id: grant.grantId }, select: { runId: true },
    })
    assert.equal(movedGrant.runId, successor.id)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('an active grant follows the one browser grant: switched off, every verb is refused', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  try {
    const grant = await createGrant(prisma, seed)
    const activated = await activatePersonalBrowserAccessGrant(depsFor(prisma, ended), {
      grantId: grant.grantId,
      userId: seed.userId,
    })
    await prisma.agent.update({
      where: { id: seed.agentId },
      // A verb's own key grants nothing once the browser grant is off.
      data: {
        toolPolicy: { [BROWSER_ACT_TOOL_ID]: true, [BROWSER_OBSERVE_TOOL_ID]: true, [BROWSER_OPEN_TOOL_ID]: false },
      },
    })

    for (const toolId of [BROWSER_ACT_TOOL_ID, BROWSER_OBSERVE_TOOL_ID]) {
      await assert.rejects(() => validatePersonalBrowserAccess(prisma, {
        agentId: seed.agentId,
        runId: seed.runId,
        sessionId: activated.sessionId,
        threadId: seed.threadId,
        toolId,
      }))
    }
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('cancelling during provider open leaves no active personal session', async () => {
  const prisma = new PrismaClient()
  const seed = await seedPrivateHome(prisma)
  const ended: string[] = []
  let allowCreate: (() => void) | undefined
  let startedCreate: (() => void) | undefined
  const createAllowed = new Promise<void>((resolve) => { allowCreate = resolve })
  const createStarted = new Promise<void>((resolve) => { startedCreate = resolve })
  const deps: CloudBrowserDeps = {
    ...depsFor(prisma, ended),
    clientFactory: () => ({
      createSession: async () => {
        startedCreate?.()
        await createAllowed
        return {
          connectUrl: 'wss://connect.browserbase.com/personal-grant',
          id: `bb-${randomUUID()}`,
          status: 'RUNNING',
        }
      },
      endSession: async (sessionId) => { ended.push(sessionId) },
      liveView: async () => ({ debuggerFullscreenUrl: 'https://browserbase.example.test', pages: [] }),
    }),
  }
  try {
    const grant = await createGrant(prisma, seed)
    const activation = activatePersonalBrowserAccessGrant(deps, {
      grantId: grant.grantId,
      userId: seed.userId,
    })
    await createStarted
    await revokePersonalBrowserAccessGrant(deps, { grantId: grant.grantId, releasedBy: 'test_cancel' })
    allowCreate?.()

    await assert.rejects(() => activation)
    const row = await prisma.browserPersonalAccessGrant.findUniqueOrThrow({ where: { id: grant.grantId } })
    assert.equal(row.status, 'revoked')
    assert.equal(row.sessionId, null)
    assert.equal(ended.length, 1)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})
