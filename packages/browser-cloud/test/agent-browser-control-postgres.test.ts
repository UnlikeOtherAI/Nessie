import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { ensureAgentBrowser } from '../src/agent-browser.js'
import {
  claimSessionControl,
  expireStaleControlClaims,
  releaseCloudBrowser,
  releaseCloudBrowserSession,
  releaseSessionControl,
  releaseSessionsForRun,
} from '../src/session-lifecycle.js'
import { seed, depsFor, connect, openSession, runDatabaseTest } from './agent-browser-storage-fixture.js'

runDatabaseTest('a team browser remains observable but refuses human control', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'control handback')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    // This context has no login rows at open. A claim is still sensitive:
    // somebody can complete SSO and close their laptop before pressing Done.
    const opened = await openSession(deps, {
      organizationId: s.organizationId,
      runId: s.runId,
      threadId: s.threadId,
      agentId: s.teamAgentId,
      requestedByUserId: s.ownerUserId,
      agentBrowser: {
        id: browser.id,
        connectionId: browser.connectionId,
        browserbaseContextId: browser.browserbaseContextId,
        hasLogins: false,
      },
    })
    const before = await prisma.cloudBrowser.findUnique({
      where: { id: opened.browserId },
      select: { authenticated: true },
    })
    assert.equal(before?.authenticated, false)

    assert.equal(
      await claimSessionControl(prisma, {
        sessionId: opened.sessionId,
        userId: s.ownerUserId,
      }),
      false,
    )
    assert.equal(
      await prisma.agentBrowserLogin.count({
        where: { agentBrowserId: browser.id, userId: s.ownerUserId },
      }),
      0,
      'a denied team control claim cannot create login provenance',
    )

    const after = await prisma.cloudBrowser.findUnique({
      where: { id: opened.browserId },
      select: { authenticated: true },
    })
    assert.equal(after?.authenticated, false)
  } finally {
    await releaseSessionsForRun(deps, { runId: s.runId, releasedBy: 'test' })
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('only the holder can hand the controls back', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'control holder')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const opened = await openSession(deps, {
      organizationId: s.organizationId,
      runId: s.runId,
      threadId: s.threadId,
      agentId: s.teamAgentId,
      requestedByUserId: s.ownerUserId,
    })
    await claimSessionControl(prisma, {
      sessionId: opened.sessionId,
      userId: s.ownerUserId,
    })

    // A bystander must not yank the controls out from under somebody
    // mid-sign-in.
    assert.equal(
      await claimSessionControl(prisma, {
        sessionId: opened.sessionId,
        userId: s.otherUserId,
      }),
      false,
    )
    assert.equal(
      await releaseSessionControl(prisma, {
        sessionId: opened.sessionId,
        userId: s.otherUserId,
      }),
      false,
    )
  } finally {
    await releaseSessionsForRun(deps, { runId: s.runId, releasedBy: 'test' })
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('an expired control claim remains private until explicit hand-back', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'expired control privacy')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  let privateRunId: string | null = null
  try {
    await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
    await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.ownerUserId } })
    const thread = await prisma.thread.findUniqueOrThrow({
      where: { id: s.threadId },
      select: { channelId: true },
    })
    await prisma.channel.update({
      where: { id: thread.channelId },
      data: {
        dmKey: `agent:${s.organizationId}:${s.ownerUserId}:${s.privateAgentId}`,
        type: 'dm',
        visibility: 'private',
      },
    })
    await prisma.channelMember.create({
      data: { channelId: thread.channelId, userId: s.ownerUserId },
    })
    await prisma.agentBinding.create({
      data: { agentId: s.privateAgentId, channelId: thread.channelId, principalUserId: null },
    })
    const privateRun = await prisma.run.create({
      data: { agentId: s.privateAgentId, threadId: s.threadId },
    })
    privateRunId = privateRun.id
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const opened = await openSession(deps, {
      organizationId: s.organizationId,
      runId: privateRun.id,
      threadId: s.threadId,
      agentId: s.privateAgentId,
      requestedByUserId: s.ownerUserId,
    })
    assert.equal(await claimSessionControl(prisma, {
      sessionId: opened.sessionId, userId: s.ownerUserId, teamId: s.otherTeamId,
    }), false, 'control of a private home cannot be claimed from another selected team')
    assert.equal(await claimSessionControl(prisma, {
      sessionId: opened.sessionId,
      userId: s.ownerUserId,
      teamId: s.teamId,
    }), true)
    await prisma.cloudBrowserSession.update({
      where: { id: opened.sessionId },
      data: { controlClaimedAt: new Date(Date.now() - 91_000) },
    })

    assert.equal(await expireStaleControlClaims(prisma), 1)
    const expired = await prisma.cloudBrowserSession.findUnique({
      where: { id: opened.sessionId },
      select: { controlledByUserId: true, browser: { select: { authenticated: true } } },
    })
    assert.deepEqual(expired, { controlledByUserId: s.ownerUserId, browser: { authenticated: true } })
  } finally {
    await releaseSessionsForRun(deps, { runId: privateRunId ?? s.runId, releasedBy: 'test' })
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a session already being released cannot be claimed again', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'release exclusivity')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const opened = await openSession(deps, {
      organizationId: s.organizationId,
      runId: s.runId,
      threadId: s.threadId,
      agentId: s.teamAgentId,
      requestedByUserId: s.ownerUserId,
    })

    // Deterministic stand-in for the real race — the tool, the terminal
    // transition and the reaper can all reach release at once. Racing them
    // with Promise.all proved nothing: the two updates serialise and the
    // interleaving that matters never happened. This asserts the property
    // directly: a browser mid-release is not claimable by a second releaser,
    // through its owner or directly.
    await prisma.cloudBrowser.update({ where: { id: opened.browserId }, data: { status: 'releasing' } })
    await prisma.cloudBrowserSession.update({ where: { id: opened.sessionId }, data: { status: 'released' } })

    const second = await releaseCloudBrowserSession(deps, {
      sessionId: opened.sessionId,
      releasedBy: 'reaper',
    })
    const third = await releaseCloudBrowser(deps, { browserId: opened.browserId, releasedBy: 'reaper' })

    assert.equal(second, false, 'a second releaser must not claim it')
    assert.equal(third, false, 'nor may the reaper')
    assert.equal(
      calls.filter((call) => call.startsWith('end:')).length,
      0,
      'and must not call the provider — the first releaser owns that',
    )
  } finally {
    await prisma.cloudBrowserSession.updateMany({
      where: { runId: s.runId },
      data: { status: 'released' },
    })
    await prisma.cloudBrowser.updateMany({ where: { organizationId: s.organizationId }, data: { status: 'released' } })
    await s.cleanup()
    await prisma.$disconnect()
  }
})
