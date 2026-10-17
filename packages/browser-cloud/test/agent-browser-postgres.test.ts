import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { ensureAgentBrowser, resolveDurableBrowserConnection } from '../src/agent-browser.js'
import { releaseSessionsForRun } from '../src/session-lifecycle.js'
import { seed, depsFor, connect, openSession, runDatabaseTest } from './agent-browser-storage-fixture.js'

runDatabaseTest('a team agent’s browser refuses to live on a personal account', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable team')
  try {
    // Only a personal connection exists.
    await connect(prisma, {
      organizationId: s.organizationId,
      scope: 'user',
      userId: s.ownerUserId,
    })

    await assert.rejects(
      resolveDurableBrowserConnection(prisma, {
        teamId: s.teamId,
        organizationId: s.organizationId,
        agentVisibility: 'team',
        agentOwnerUserId: s.ownerUserId,
      }),
      // Its state would otherwise be reachable through runs the account's
      // owner never requested.
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_NO_CONNECTION',
    )
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a private agent prefers its owner’s account over the company one', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable private')
  const calls: string[] = []
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    await connect(prisma, {
      organizationId: s.organizationId,
      scope: 'user',
      userId: s.ownerUserId,
    })

    const chosen = await resolveDurableBrowserConnection(prisma, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentVisibility: 'private',
      agentOwnerUserId: s.ownerUserId,
      principalUserId: null,
    })

    // On the company account, the company's Browserbase admin could replay a
    // private agent's browsing — not the privacy the label implies.
    assert.equal(chosen.scope, 'user')
    const browser = await ensureAgentBrowser(depsFor(prisma, calls), {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: s.ownerUserId,
    })
    assert.equal(browser.principalUserId, s.ownerUserId)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a scheduled run never bills somebody’s personal account', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable unattended')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    // Only a personal connection exists, and the private agent's browser
    // legitimately lives on it.
    await connect(prisma, {
      organizationId: s.organizationId,
      scope: 'user',
      userId: s.ownerUserId,
    })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: s.ownerUserId,
    })
    const attach = {
      id: browser.id,
      connectionId: browser.connectionId,
      browserbaseContextId: browser.browserbaseContextId,
      hasLogins: false,
    }

    // A run the owner asked for is fine.
    await openSession(deps, {
      organizationId: s.organizationId,
      runId: s.runId,
      threadId: s.threadId,
      agentId: s.privateAgentId,
      requestedByUserId: s.ownerUserId,
      agentBrowser: attach,
    })
    await releaseSessionsForRun(deps, { runId: s.runId, releasedBy: 'test' })

    // A scheduled one has no requester, so it must not spend their hours —
    // the count of logins is irrelevant, it is whose money it is.
    await assert.rejects(
      openSession(deps, {
        organizationId: s.organizationId,
        runId: s.secondRunId,
        threadId: s.threadId,
        agentId: s.privateAgentId,
        requestedByUserId: null,
        agentBrowser: attach,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_NO_CONNECTION',
    )
  } finally {
    await releaseSessionsForRun(deps, { runId: s.secondRunId, releasedBy: 'test' })
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a personal session is one per person per team, shared by that person’s agents', async () => {
  const prisma = new PrismaClient()
  const calls: string[] = []
  const s = await seed(prisma, 'principal')
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const deps = depsFor(prisma, calls)
    const personal = (teamId: string, principalUserId: string | null) =>
      ensureAgentBrowser(deps, { teamId, organizationId: s.organizationId, principalUserId })

    const forOwner = await personal(s.teamId, s.ownerUserId)
    const forOther = await personal(s.teamId, s.otherUserId)
    assert.notEqual(forOwner.id, forOther.id, 'two people must not share one personal session')
    assert.notEqual(
      forOwner.browserbaseContextId,
      forOther.browserbaseContextId,
      'two people must not share one Browserbase context — that is the cookie jar',
    )
    // Coming back — from the assistant or a personal agent alike — gets the
    // same person's one session: it names the person, never an agent.
    assert.equal((await personal(s.teamId, s.ownerUserId)).id, forOwner.id)
    const stored = await prisma.agentBrowser.findUniqueOrThrow({
      where: { id: forOwner.id },
      select: { kind: true, principalUserId: true, teamId: true },
    })
    assert.deepEqual(stored, { kind: 'personal', principalUserId: s.ownerUserId, teamId: s.teamId })

    // The same person in another team has another session there.
    const elsewhere = await personal(s.otherTeamId, s.ownerUserId)
    assert.notEqual(elsewhere.id, forOwner.id)
    // And the team session is neither of them.
    const team = await personal(s.teamId, null)
    assert.equal(team.kind, 'team')
    assert.equal(team.principalUserId, null)
    assert.notEqual(team.id, forOwner.id)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})
