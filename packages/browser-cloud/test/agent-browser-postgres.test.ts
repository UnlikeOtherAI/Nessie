import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'
import { ensureAgentBrowser, resolveDurableBrowserConnection } from '../src/agent-browser.js'
import { agentBrowserLoginStatus, recordAgentBrowserLogin } from '../src/agent-browser-access.js'
import { releaseSessionsForRun } from '../src/session-lifecycle.js'

import { runDatabaseTest, openSession, seed, depsFor, connect } from './agent-browser-postgres-fixture.js'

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


runDatabaseTest('a personal browser uses the platform provider but retains its original principal', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable private')
  const calls: string[] = []
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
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

    assert.equal(chosen.scope, 'platform')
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


runDatabaseTest('a team’s agents share its one team session, reused across runs', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable reuse')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })

    const first = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    const second = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })

    assert.equal(first.id, second.id)
    assert.equal(
      calls.filter((call) => call.startsWith('context:create')).length,
      1,
      'the second call must reuse the context, not mint another',
    )
    // The team session names no agent and no person.
    const stored = await prisma.agentBrowser.findUniqueOrThrow({
      where: { id: first.id },
      select: { kind: true, principalUserId: true, teamId: true },
    })
    assert.deepEqual(stored, { kind: 'team', principalUserId: null, teamId: s.teamId })

    // Another agent of the team reaches the same login store: a site signed
    // into once is signed in for both.
    const sibling = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    assert.equal(sibling.id, first.id)
    assert.equal(sibling.browserbaseContextId, first.browserbaseContextId)

    // An agent of another team opens its own team's session, never this one.
    const elsewhere = await ensureAgentBrowser(deps, {
      teamId: s.otherTeamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    assert.notEqual(elsewhere.id, first.id)
    assert.notEqual(elsewhere.browserbaseContextId, first.browserbaseContextId)
    assert.equal(elsewhere.teamId, s.otherTeamId)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})


runDatabaseTest('one agent cannot open its own browser in two runs at once', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable single session')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    const attach = {
      id: browser.id,
      connectionId: browser.connectionId,
      browserbaseContextId: browser.browserbaseContextId,
      hasLogins: false,
    }

    await openSession(deps, {
      organizationId: s.organizationId,
      runId: s.runId,
      threadId: s.threadId,
      agentId: s.teamAgentId,
      requestedByUserId: s.ownerUserId,
      agentBrowser: attach,
    })

    // Browserbase warns two sessions on one context make sites force logouts.
    await assert.rejects(
      openSession(deps, {
        organizationId: s.organizationId,
        runId: s.secondRunId,
        threadId: s.threadId,
        agentId: s.teamAgentId,
        requestedByUserId: s.ownerUserId,
        agentBrowser: attach,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_SESSION_ALREADY_OPEN',
    )

    // The context is attached with persist, which is what makes tomorrow's
    // run find the login still there.
    assert.ok(
      calls.some((call) => call.includes(`${browser.browserbaseContextId}:true`)),
      'the durable session must attach its context with persist',
    )
  } finally {
    await releaseSessionsForRun(deps, { runId: s.runId, releasedBy: 'test' })
    await s.cleanup()
    await prisma.$disconnect()
  }
})


runDatabaseTest('a session on a private browser with logins is authenticated from the first frame', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable authenticated')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, {
      organizationId: s.organizationId,
      scope: 'platform',
      userId: s.ownerUserId,
    })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: s.ownerUserId,
    })
    await recordAgentBrowserLogin(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
      userId: s.ownerUserId,
      serviceHint: 'Google — owner@example.com',
    })

    const opened = await openSession(deps, {
      organizationId: s.organizationId,
      runId: s.runId,
      threadId: s.threadId,
      agentId: s.privateAgentId,
      requestedByUserId: s.ownerUserId,
      agentBrowser: {
        id: browser.id,
        connectionId: browser.connectionId,
        browserbaseContextId: browser.browserbaseContextId,
        hasLogins: true,
      },
    })

    const row = await prisma.cloudBrowser.findUnique({
      where: { id: opened.browserId },
      select: { authenticated: true },
    })
    // Before any page loads: an empty basis publishes to everyone, so this
    // must be true at open, not discovered later.
    assert.equal(row?.authenticated, true)
  } finally {
    await releaseSessionsForRun(deps, { runId: s.runId, releasedBy: 'test' })
    await s.cleanup()
    await prisma.$disconnect()
  }
})


runDatabaseTest('a team session takes a human login only with the signer’s team-wide confirmation', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'team login confirmation')
  const calls: string[] = []
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
    await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.ownerUserId } })
    const browser = await ensureAgentBrowser(depsFor(prisma, calls), {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })

    // Team membership alone is not consent to share a login with every agent.
    await assert.rejects(
      recordAgentBrowserLogin(prisma, {
        organizationId: s.organizationId,
        agentBrowserId: browser.id,
        serviceHint: 'Mail',
        userId: s.ownerUserId,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_TEAM_SHARE_UNCONFIRMED',
    )
    // Somebody outside the team cannot sign it in, confirmation or not.
    await assert.rejects(
      recordAgentBrowserLogin(prisma, {
        organizationId: s.organizationId,
        agentBrowserId: browser.id,
        serviceHint: 'Mail',
        sharedWithTeamConfirmed: true,
        userId: s.otherUserId,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_NO_SESSION',
    )
    assert.equal(await prisma.agentBrowserLogin.count({ where: { agentBrowserId: browser.id } }), 0)

    await recordAgentBrowserLogin(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
      serviceHint: 'Mail',
      sharedWithTeamConfirmed: true,
      userId: s.ownerUserId,
    })
    const login = await prisma.agentBrowserLogin.findFirstOrThrow({
      where: { agentBrowserId: browser.id },
      select: { teamShareConfirmedAt: true, userId: true },
    })
    // The login records who confirmed it.
    assert.equal(login.userId, s.ownerUserId)
    assert.ok(login.teamShareConfirmedAt)

    // The team's other agent opens the same store signed in, and may use it.
    const sibling = await ensureAgentBrowser(depsFor(prisma, calls), {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    assert.equal(sibling.id, browser.id)
    assert.equal(sibling.loginCount, 1)
    assert.deepEqual(agentBrowserLoginStatus(sibling), { kind: 'team', permitsSensitiveUse: true })
    // An agent of another team opens its own empty session.
    const elsewhere = await ensureAgentBrowser(depsFor(prisma, calls), {
      teamId: s.otherTeamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    assert.equal(elsewhere.loginCount, 0)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})


runDatabaseTest('a personal session is one per person per team, shared by that person’s agents', async () => {
  const prisma = new PrismaClient()
  const calls: string[] = []
  const s = await seed(prisma, 'principal')
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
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
