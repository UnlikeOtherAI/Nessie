import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'

import type { BrowserbaseClient } from '../src/browserbase-client.js'
import {
  ensureAgentBrowser,
  reconcileTombstonedAgentBrowsers,
  resetAgentBrowser,
  resolveDurableBrowserConnection,
} from '../src/agent-browser.js'
import { agentBrowserLoginStatus, recordAgentBrowserLogin } from '../src/agent-browser-access.js'
import {
  claimSessionControl,
  expireStaleControlClaims,
  openCloudBrowserSession,
  reapExpiredCloudBrowserSessions,
  releaseCloudBrowserSession,
  releaseSessionControl,
  releaseSessionsForRun,
} from '../src/session-lifecycle.js'
import type { CloudBrowserDeps, OpenSessionInput } from '../src/session-lifecycle.js'

/**
 * The durable-browser rules are all storage-level or money-level: which
 * account may hold a browser, that a team's agents share its one team session
 * and another team's never reach it, that one store cannot be open twice at
 * once, and that a reset stops pointing at a context before anything deletes
 * it. None survives a stub.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * These tests are about who may hold a browser, not about re-attaching to one,
 * so the capability arguments are supplied once here rather than at every open.
 */
const openSession = (
  deps: CloudBrowserDeps,
  input: Omit<OpenSessionInput, 'encryptionSecret' | 'originGate'>,
) =>
  openCloudBrowserSession(deps, {
    ...input,
    encryptionSecret: 'test-auth-secret',
    originGate: { authenticatedOrigins: [], touchedAuthenticated: false, currentUrl: null },
  })

type Seed = {
  organizationId: string
  ownerUserId: string
  otherUserId: string
  projectId: string
  teamId: string
  teamAgentId: string
  /** A second ordinary agent of the same team. */
  secondTeamAgentId: string
  /** Another team of the same organisation, with an agent of its own. */
  otherTeamId: string
  otherTeamAgentId: string
  privateAgentId: string
  threadId: string
  runId: string
  secondRunId: string
  cleanup: () => Promise<void>
}

const seed = async (prisma: PrismaClient, label: string): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `${label} ${suffix}` } })
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `owner-${suffix}@example.com` },
  })
  const other = await prisma.user.create({
    data: { displayName: 'Other', email: `other-${suffix}@example.com` },
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, userId: owner.id, role: 'owner' },
      { organizationId: organization.id, userId: other.id, role: 'member' },
    ],
  })
  const project = await prisma.project.create({
    data: { name: `p-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: `c-${suffix}`,
      slug: `c-${suffix.slice(0, 8)}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
  const teamAgent = await prisma.agent.create({
    data: {
      name: `ws-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const secondTeamAgent = await prisma.agent.create({
    data: {
      name: `ws2-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const otherProject = await prisma.project.create({
    data: { name: `p2-${suffix}`, organizationId: organization.id },
  })
  const otherTeam = await prisma.team.create({ data: { name: `t2-${suffix}`, projectId: otherProject.id } })
  const otherTeamAgent = await prisma.agent.create({
    data: {
      name: `ot-${suffix}`,
      organizationId: organization.id,
      projectId: otherProject.id,
      teamId: otherTeam.id,
    },
  })
  const privateAgent = await prisma.agent.create({
    data: {
      name: `pr-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
      visibility: 'private',
      ownerUserId: owner.id,
    },
  })
  const run = await prisma.run.create({
    data: { agentId: teamAgent.id, threadId: thread.id },
  })
  const secondRun = await prisma.run.create({
    data: { agentId: teamAgent.id, threadId: thread.id },
  })

  return {
    organizationId: organization.id,
    ownerUserId: owner.id,
    otherUserId: other.id,
    projectId: project.id,
    teamId: team.id,
    teamAgentId: teamAgent.id,
    secondTeamAgentId: secondTeamAgent.id,
    otherTeamId: otherTeam.id,
    otherTeamAgentId: otherTeamAgent.id,
    privateAgentId: privateAgent.id,
    threadId: thread.id,
    runId: run.id,
    secondRunId: secondRun.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [owner.id, other.id] } } })
    },
  }
}

const fakeClient = (calls: string[]): BrowserbaseClient => ({
  createSession: async (input) => {
    const id = `bb-${randomUUID()}`
    calls.push(`session:${id}:${input.contextId ?? 'none'}:${input.persistContext ?? false}`)
    return { id, connectUrl: 'wss://connect.browserbase.com/x', status: 'RUNNING' }
  },
  endSession: async (id) => { calls.push(`end:${id}`) },
  liveView: async () => ({ debuggerFullscreenUrl: 'https://x.browserbase.com/v', pages: [] }),
  createContext: async () => {
    const id = `ctx-${randomUUID()}`
    calls.push(`context:create:${id}`)
    return { id }
  },
  deleteContext: async (id) => { calls.push(`context:delete:${id}`) },
})

const depsFor = (prisma: PrismaClient, calls: string[]): CloudBrowserDeps => ({
  prisma,
  resolveSecret: async () => 'bb-api-key',
  clientFactory: () => fakeClient(calls),
})

const connect = (
  prisma: PrismaClient,
  input: { organizationId: string; scope: 'organization' | 'user'; userId?: string },
) => prisma.cloudBrowserConnection.create({
  data: {
    organizationId: input.organizationId,
    scope: input.scope,
    userId: input.userId ?? null,
    projectId: input.scope === 'user' ? 'personal' : 'company',
    apiKeyRef: `secret_browserbase_${input.scope}`,
    createdByUserId: input.userId ?? input.organizationId,
  },
})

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
      agentId: s.privateAgentId,
      agentVisibility: 'private',
      agentOwnerUserId: s.ownerUserId,
      principalUserId: null,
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
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })

    const first = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
    const second = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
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
      select: { agentId: true, kind: true, principalUserId: true, teamId: true },
    })
    assert.deepEqual(stored, { agentId: null, kind: 'team', principalUserId: null, teamId: s.teamId })

    // Another agent of the team reaches the same login store: a site signed
    // into once is signed in for both.
    const sibling = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.secondTeamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
    assert.equal(sibling.id, first.id)
    assert.equal(sibling.browserbaseContextId, first.browserbaseContextId)

    // An agent of another team opens its own team's session, never this one.
    const elsewhere = await ensureAgentBrowser(deps, {
      teamId: s.otherTeamId,
      organizationId: s.organizationId,
      agentId: s.otherTeamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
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
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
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
      scope: 'user',
      userId: s.ownerUserId,
    })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.privateAgentId,
      agentVisibility: 'private',
      agentOwnerUserId: s.ownerUserId,
      principalUserId: null,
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

    const row = await prisma.cloudBrowserSession.findUnique({
      where: { id: opened.sessionId },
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
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.ownerUserId } })
    const browser = await ensureAgentBrowser(depsFor(prisma, calls), {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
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
      agentId: s.secondTeamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
    assert.equal(sibling.id, browser.id)
    assert.equal(sibling.loginCount, 1)
    assert.deepEqual(agentBrowserLoginStatus(sibling), { kind: 'team', permitsSensitiveUse: true })
    // An agent of another team opens its own empty session.
    const elsewhere = await ensureAgentBrowser(depsFor(prisma, calls), {
      teamId: s.otherTeamId,
      organizationId: s.organizationId,
      agentId: s.otherTeamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
    assert.equal(elsewhere.loginCount, 0)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('reset stops pointing at the context before anything deletes it', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable reset')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
    await prisma.agentBrowserLogin.create({
      data: {
        organizationId: s.organizationId,
        agentBrowserId: browser.id,
        userId: s.ownerUserId,
        serviceHint: 'Google',
      },
    })

    const result = await resetAgentBrowser(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
    })
    assert.equal(result.tombstoned, true)

    // Tombstoned first: no run can reach it, and the logins are gone because
    // they describe state that no longer exists.
    const tombstoned = await prisma.agentBrowser.findUnique({
      where: { id: browser.id },
      select: { status: true, browserbaseContextId: true },
    })
    assert.equal(tombstoned?.status, 'tombstoned')
    assert.equal(
      await prisma.agentBrowserLogin.count({ where: { agentBrowserId: browser.id } }),
      0,
    )
    assert.ok(
      !calls.some((call) => call.startsWith('context:delete')),
      'the remote delete belongs to the reconciler, not the transaction',
    )

    // The next open gets a fresh browser rather than the retired one.
    const fresh = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
    assert.notEqual(fresh.id, browser.id)

    const deleted = await reconcileTombstonedAgentBrowsers(deps, { limit: 5 })
    assert.equal(deleted, 1)
    assert.ok(calls.includes(`context:delete:${tombstoned?.browserbaseContextId}`))
    assert.equal(await prisma.agentBrowser.count({ where: { id: browser.id } }), 0)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('reset refuses while a browser stop remains unknown', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable reset busy')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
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
    await prisma.cloudBrowserSession.update({
      where: { id: opened.sessionId },
      data: { status: 'unknown' },
    })

    await assert.rejects(
      resetAgentBrowser(prisma, {
        organizationId: s.organizationId,
        agentBrowserId: browser.id,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_CAPACITY',
    )
  } finally {
    await releaseSessionsForRun(deps, { runId: s.runId, releasedBy: 'test' })
    await s.cleanup()
    await prisma.$disconnect()
  }
})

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
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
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
    const before = await prisma.cloudBrowserSession.findUnique({
      where: { id: opened.sessionId },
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

    const after = await prisma.cloudBrowserSession.findUnique({
      where: { id: opened.sessionId },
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
      sessionId: opened.sessionId,
      userId: s.ownerUserId,
    }), true)
    await prisma.cloudBrowserSession.update({
      where: { id: opened.sessionId },
      data: { controlClaimedAt: new Date(Date.now() - 91_000) },
    })

    assert.equal(await expireStaleControlClaims(prisma), 1)
    const expired = await prisma.cloudBrowserSession.findUnique({
      where: { id: opened.sessionId },
      select: { authenticated: true, controlledByUserId: true },
    })
    assert.deepEqual(expired, { authenticated: true, controlledByUserId: s.ownerUserId })
  } finally {
    await releaseSessionsForRun(deps, { runId: privateRunId ?? s.runId, releasedBy: 'test' })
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
      agentId: s.privateAgentId,
      agentVisibility: 'private',
      agentOwnerUserId: s.ownerUserId,
      principalUserId: null,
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
    // directly: a session mid-release is not claimable by a second releaser.
    await prisma.cloudBrowserSession.update({
      where: { id: opened.sessionId },
      data: { status: 'releasing' },
    })

    const second = await releaseCloudBrowserSession(deps, {
      sessionId: opened.sessionId,
      releasedBy: 'reaper',
    })

    assert.equal(second, false, 'a second releaser must not claim it')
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
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a session whose remote stop failed is retried, not abandoned', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'unknown retry')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    const connection = await connect(prisma, {
      organizationId: s.organizationId,
      scope: 'organization',
    })
    // `unknown` is what a failed provider stop leaves behind — the row most
    // likely to still be costing money, and previously the one the reaper
    // skipped forever.
    const stranded = await prisma.cloudBrowserSession.create({
      data: {
        organizationId: s.organizationId,
        connectionId: connection.id,
        runId: s.runId,
        threadId: s.threadId,
        agentId: s.teamAgentId,
        browserbaseSessionId: 'bb-unknown',
        status: 'unknown',
        expiresAt: new Date(Date.now() - 60_000),
      },
    })

    await assert.rejects(
      openSession(deps, {
        organizationId: s.organizationId,
        runId: s.runId,
        threadId: s.threadId,
        agentId: s.teamAgentId,
        requestedByUserId: s.ownerUserId,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_SESSION_ALREADY_OPEN',
      'an unknown remote session still exclusively owns its run',
    )

    await reapExpiredCloudBrowserSessions(deps, { limit: 10 })

    assert.ok(calls.includes('end:bb-unknown'), 'the reaper must retry the provider stop')
    const row = await prisma.cloudBrowserSession.findUnique({
      where: { id: stranded.id },
      select: { status: true },
    })
    assert.equal(row?.status, 'released')
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a reconciler that loses the tombstone claim deletes nothing', async () => {
  // Horizontal-scaling audit 5.10: the reconciler read tombstoned rows and
  // deleted them with no claim, so on N instances the same snapshot was acted
  // on N times — one won, and every loser's provider error was written to
  // `lastError` as though the row itself were broken. The claim is a
  // conditional `tombstoned → deleting`, and only real Postgres can decide it.
  const prisma = new PrismaClient()
  const peer = new PrismaClient()
  const s = await seed(prisma, 'durable claim')
  const calls: string[] = []
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const browser = await ensureAgentBrowser(depsFor(prisma, calls), {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
    const claimed = await prisma.agentBrowser.findUniqueOrThrow({
      where: { id: browser.id },
      select: { browserbaseContextId: true },
    })
    await resetAgentBrowser(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
    })

    // A peer reconciler claims the row between this one's snapshot and its own
    // claim — the interleaving read-then-delete could not survive.
    let races = 0
    const raced = prisma.$extends({
      query: {
        agentBrowser: {
          findMany: async ({ args, query }) => {
            const rows = await query(args)
            if (races === 0) {
              races += 1
              await peer.agentBrowser.updateMany({
                where: { id: browser.id, status: 'tombstoned' },
                data: { status: 'deleting' },
              })
            }
            return rows
          },
        },
      },
    }) as unknown as PrismaClient

    await reconcileTombstonedAgentBrowsers(depsFor(raced, calls), { limit: 5 })
    assert.equal(races, 1)
    assert.ok(
      !calls.includes(`context:delete:${claimed.browserbaseContextId}`),
      'the loser must not call Browserbase for a context the winner is deleting',
    )
    const row = await prisma.agentBrowser.findUnique({
      where: { id: browser.id },
      select: { lastError: true, status: true },
    })
    // Still the winner's to finish, and with no invented error on it.
    assert.equal(row?.status, 'deleting')
    assert.equal(row?.lastError, null)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
    await peer.$disconnect()
  }
})

/**
 * Force a row into `deleting` with an `updated_at` of this age, the way a
 * process killed mid-delete leaves it behind. Raw SQL because Prisma stamps
 * `@updatedAt` on every write it issues, so it cannot age a row.
 */
const strandInDeleting = async (
  prisma: PrismaClient,
  id: string,
  ageMinutes: number,
): Promise<void> => {
  await prisma.$executeRaw(Prisma.sql`
    UPDATE agent_browsers
    SET status = 'deleting'::"AgentBrowserStatus",
        updated_at = now() - make_interval(mins => ${ageMinutes}::int)
    WHERE id = ${id}::uuid
  `)
}

runDatabaseTest('a browser stranded in deleting is reclaimed once it is old enough', async () => {
  // The leak this closes: the claim moves `tombstoned → deleting` before the
  // provider call, and the sweep only ever selected `tombstoned`. A process
  // killed between the two left the row in `deleting` for good, so the remote
  // context — which holds encrypted login state — stayed in somebody's
  // Browserbase account with no reaper and no alert.
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable stranded delete')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
    await resetAgentBrowser(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
    })
    // Past the ten-minute horizon: a delete that has made no progress for this
    // long belongs to a process that is not coming back.
    await strandInDeleting(prisma, browser.id, 30)

    const deleted = await reconcileTombstonedAgentBrowsers(deps, { limit: 5 })

    assert.equal(deleted, 1)
    assert.ok(
      calls.includes(`context:delete:${browser.browserbaseContextId}`),
      'the context behind a stranded claim must actually be deleted',
    )
    assert.equal(await prisma.agentBrowser.count({ where: { id: browser.id } }), 0)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a fresh deleting claim is left to the instance that took it', async () => {
  // The other half of the horizon. If a `deleting` row were claimable
  // immediately, the status would stop being a claim at all: the next tick —
  // on this replica or any other — would call Browserbase for a context whose
  // delete is still in flight, which is the duplicate provider call the claim
  // was added to prevent.
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable fresh delete')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
    await resetAgentBrowser(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
    })
    // Inside the horizon: somebody is working on it.
    await strandInDeleting(prisma, browser.id, 1)

    const deleted = await reconcileTombstonedAgentBrowsers(deps, { limit: 5 })

    assert.equal(deleted, 0)
    assert.ok(
      !calls.includes(`context:delete:${browser.browserbaseContextId}`),
      'a claim younger than the horizon is not this tick\u2019s to take',
    )
    const row = await prisma.agentBrowser.findUnique({
      where: { id: browser.id },
      select: { lastError: true, status: true },
    })
    assert.equal(row?.status, 'deleting')
    assert.equal(row?.lastError, null)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a failed provider delete hands the row back for the next sweep', async () => {
  // The other half of the claim: `deleting` must not be a one-way door, or a
  // provider blip strands an encrypted context nobody will ever look at again.
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable claim retry')
  const calls: string[] = []
  const failing: CloudBrowserDeps = {
    ...depsFor(prisma, calls),
    clientFactory: () => ({
      ...fakeClient(calls),
      deleteContext: async () => {
        throw new Error('browserbase is down')
      },
    }),
  }
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const browser = await ensureAgentBrowser(depsFor(prisma, calls), {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: null,
    })
    await resetAgentBrowser(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
    })

    await reconcileTombstonedAgentBrowsers(failing, { limit: 5 })

    const row = await prisma.agentBrowser.findUnique({
      where: { id: browser.id },
      select: { lastError: true, status: true },
    })
    assert.equal(row?.status, 'tombstoned')
    assert.equal(row?.lastError, 'browserbase is down')
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

/**
 * The isolation the product promises, at the level it actually lives: a
 * Browserbase context.
 *
 * The Personal Assistant is ONE agent row per organisation — everyone meets it
 * through their own DM and their own presence binding, not their own agent. So
 * keyed by agent alone, every colleague shared a cookie jar: one person's
 * Gmail sat inside everybody's assistant, and that is the case this pins.
 * An ordinary team agent keeps one shared browser on purpose, which is what
 * its sharing banner promises, so that is pinned here too — the two rules are
 * one decision and would drift apart if only one were tested.
 */
runDatabaseTest('a per-person agent gives each person their own cookie jar', async () => {
  const prisma = new PrismaClient()
  const calls: string[] = []
  const s = await seed(prisma, 'principal')
  try {
    const second = { id: s.otherUserId }
    await connect(prisma, { organizationId: s.organizationId, scope: 'organization' })
    const assistant = await prisma.agent.create({
      data: {
        name: `pa-${randomUUID()}`,
        organizationId: s.organizationId,
        projectId: s.projectId,
        teamId: s.teamId,
        agentKind: 'personal_assistant',
        systemManaged: true,
        // `agents_system_managed_invariants_chk` requires this exact shape for
        // an assistant, and the shape is the reason it is per-person: a DM-only
        // surface that acts as whoever asked.
        surfacePolicy: 'dm_only',
        delegationMode: 'act_as_requesting_user',
      },
    })
    const deps = depsFor(prisma, calls)
    const forOwner = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: assistant.id,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: s.ownerUserId,
    })
    const forSecond = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: assistant.id,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: second.id,
    })

    assert.notEqual(forOwner.id, forSecond.id, 'two people must not share one browser row')
    assert.notEqual(
      forOwner.browserbaseContextId,
      forSecond.browserbaseContextId,
      'two people must not share one Browserbase context — that is the cookie jar',
    )

    // Coming back gets your own, not whichever existed first.
    const ownerAgain = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: assistant.id,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: s.ownerUserId,
    })
    assert.equal(ownerAgain.id, forOwner.id)

    // A run with nobody behind it — a schedule — must not reach for somebody's.
    await assert.rejects(
      ensureAgentBrowser(deps, {
        teamId: s.teamId,
        organizationId: s.organizationId,
        agentId: assistant.id,
        agentVisibility: 'team',
        agentOwnerUserId: null,
        principalUserId: null,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_NO_CONNECTION',
    )

    const rows = await prisma.agentBrowser.findMany({
      where: { agentId: assistant.id, status: 'active' },
      select: { principalUserId: true },
      orderBy: { createdAt: 'asc' },
    })
    assert.deepEqual(
      rows.map((row) => row.principalUserId).sort(),
      [s.ownerUserId, second.id].sort(),
      'every row carries its owner',
    )

    // An ordinary team agent is the other half of the rule: one jar, shared.
    const shared = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: s.ownerUserId,
    })
    const sharedForSecond = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      agentId: s.teamAgentId,
      agentVisibility: 'team',
      agentOwnerUserId: null,
      principalUserId: second.id,
    })
    assert.equal(shared.id, sharedForSecond.id, 'a shared agent keeps one browser for its team')
    assert.equal(shared.principalUserId ?? null, null)

  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})
