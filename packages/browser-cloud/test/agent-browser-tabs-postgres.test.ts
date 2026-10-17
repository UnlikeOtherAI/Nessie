import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { createLocalBrowserMembers } from './local-browser-members.js'

import type { BrowserbaseClient } from '../src/browserbase-client.js'
import type { CdpClient } from '../src/cdp-client.js'
import {
  listAgentBrowserTabs,
  persistAgentBrowserTabs,
  type CapturedTab,
} from '../src/agent-browser-tabs.js'
import { resumeAgentBrowser } from '../src/resume.js'
import { attachOwnedPage } from '../src/tab-handles.js'
import {
  cloudBrowserSettings,
  openCloudBrowserSession,
  releaseCloudBrowserSession,
  releaseSessionsForRun,
  touchResumedSession,
  type CloudBrowserDeps,
} from '../src/session-lifecycle.js'

/**
 * What survives a session: each owner's tabs, as a set; a resume that opens
 * the same browser on the same account with no run and the idle TTL; the idle
 * window moving while somebody watches and stopping at the cap; and the last
 * state written before every stop. All storage- or money-level, none provable
 * on a stub.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `tabs ${suffix}` } })
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `tabs-${suffix}@example.com` },
  })
  await createLocalBrowserMembers(prisma, [{ organizationId: organization.id, userId: owner.id, role: 'owner' }])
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
  const agent = await prisma.agent.create({
    data: {
      name: `a-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const sibling = await prisma.agent.create({
    data: {
      name: `b-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      organizationId: organization.id,
      scope: 'organization',
      projectId: 'company',
      apiKeyRef: `secret_browserbase_${suffix}`,
      createdByUserId: owner.id,
    },
  })
  return {
    organizationId: organization.id,
    ownerUserId: owner.id,
    agentId: agent.id,
    siblingAgentId: sibling.id,
    threadId: thread.id,
    teamId: team.id,
    connectionId: connection.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.delete({ where: { id: owner.id } })
    },
  }
}

/** The team's one team session, as `ensureAgentBrowser` would have made it. */
const teamSession = (
  prisma: PrismaClient,
  s: Awaited<ReturnType<typeof seed>>,
  contextId: string,
) => prisma.agentBrowser.create({
  data: {
    organizationId: s.organizationId,
    teamId: s.teamId,
    kind: 'team',
    connectionId: s.connectionId,
    browserbaseContextId: contextId,
  },
})

const fakeClient = (calls: string[]): BrowserbaseClient => ({
  createSession: async (input) => {
    const id = `bb-${randomUUID()}`
    calls.push(`session:${input.contextId ?? 'none'}`)
    return { id, connectUrl: 'wss://connect.browserbase.com/x', status: 'RUNNING' }
  },
  endSession: async (id) => { calls.push(`end:${id}`) },
  liveView: async () => ({ debuggerFullscreenUrl: 'https://x.browserbase.com/v', pages: [] }),
  createContext: async () => ({ id: `ctx-${randomUUID()}` }),
  deleteContext: async () => undefined,
})

/**
 * A browser with these pages open (`t0`, `t1`, …); a tab it is asked to
 * create joins them. Records what it was asked to do.
 */
const fakeCdp = (pages: Array<{ url: string; title: string }>, calls: string[]): CdpClient => {
  const open = pages.map((page, index) => ({ ...page, targetId: `t${index}`, type: 'page' }))
  let next = open.length
  return {
    call: async (method, params, options) => {
      calls.push(`${method}:${String(params?.url ?? params?.targetId ?? '')}`)
      if (method === 'Target.attachToTarget') return { sessionId: `s-${String(params?.targetId)}` }
      if (method === 'Target.createTarget') {
        const targetId = `t${next++}`
        open.push({ url: String(params?.url ?? 'about:blank'), title: '', targetId, type: 'page' })
        return { targetId }
      }
      if (method === 'Page.captureScreenshot') {
        return { data: Buffer.from(`jpeg:${String(options?.sessionId)}`).toString('base64') }
      }
      return {}
    },
    pageSessionId: () => 'page',
    attachToPage: async () => 'page',
    targets: async () => open.map((page) => ({ ...page })),
    close: () => { calls.push('close') },
    closed: new Promise(() => undefined),
  }
}

/** A new browser starts on one blank page, which its opener holds. */
const BLANK = [{ url: 'about:blank', title: '' }]

const deps = (
  prisma: PrismaClient,
  calls: string[],
  cdp: CdpClient,
  now?: () => Date,
): CloudBrowserDeps => ({
  prisma,
  resolveSecret: async () => 'bb-key',
  clientFactory: () => fakeClient(calls),
  connect: async () => cdp,
  encryptionSecret: 'test-auth-secret',
  now,
})

const tab = (position: number, url: string, picture: boolean): CapturedTab => ({
  position,
  url,
  title: `Title ${position}`,
  screenshot: picture ? Uint8Array.from(Buffer.from(`shot-${position}`)) : null,
  screenshotMime: picture ? 'image/jpeg' : null,
})

runDatabaseTest('tabs are a set: a capture replaces what was there', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const browser = await teamSession(prisma, s, 'ctx-1')
    const where = { organizationId: s.organizationId, agentBrowserId: browser.id, owner: { agentId: s.agentId } }
    await persistAgentBrowserTabs(prisma, {
      ...where,
      tabs: [tab(0, 'https://a.example', true), tab(1, 'https://b.example', false)],
    })
    let rows = await listAgentBrowserTabs(prisma, where)
    assert.deepEqual(
      rows.map((row) => [row.position, row.url, row.screenshotDataUrl !== null, row.capturedAt !== null]),
      [
        // Seen now whether or not the picture came out.
        [0, 'https://a.example', true, true],
        [1, 'https://b.example', false, true],
      ],
    )
    assert.ok(rows[0]?.screenshotDataUrl?.startsWith('data:image/jpeg;base64,'))

    // A tab the agent closed must not linger as one it still has.
    await persistAgentBrowserTabs(prisma, { ...where, tabs: [tab(0, 'https://c.example', true)] })
    rows = await listAgentBrowserTabs(prisma, where)
    assert.deepEqual(rows.map((row) => row.url), ['https://c.example'])

    await persistAgentBrowserTabs(prisma, { ...where, tabs: [] })
    assert.deepEqual(await listAgentBrowserTabs(prisma, where), [])
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('in a team session each agent keeps its own tabs and never reads another’s', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const browser = await teamSession(prisma, s, 'ctx-owners')
    const mine = { organizationId: s.organizationId, agentBrowserId: browser.id, owner: { agentId: s.agentId } }
    const theirs = { ...mine, owner: { agentId: s.siblingAgentId } }
    await persistAgentBrowserTabs(prisma, { ...mine, tabs: [tab(0, 'https://mine.example', true)] })
    await persistAgentBrowserTabs(prisma, {
      ...theirs,
      tabs: [tab(0, 'https://theirs.example', true), tab(1, 'https://theirs-too.example', false)],
    })

    assert.deepEqual((await listAgentBrowserTabs(prisma, mine)).map((row) => row.url), ['https://mine.example'])
    assert.deepEqual(
      (await listAgentBrowserTabs(prisma, theirs)).map((row) => row.url),
      ['https://theirs.example', 'https://theirs-too.example'],
    )
    // Rewriting one owner's set leaves the other's untouched.
    await persistAgentBrowserTabs(prisma, { ...mine, tabs: [] })
    assert.deepEqual(await listAgentBrowserTabs(prisma, mine), [])
    assert.equal((await listAgentBrowserTabs(prisma, theirs)).length, 2)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a resume reopens the same browser with no run, own tabs restored, on the idle TTL', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const calls: string[] = []
  const cdpCalls: string[] = []
  try {
    const browser = await teamSession(prisma, s, 'ctx-resume')
    await persistAgentBrowserTabs(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
      owner: { agentId: s.agentId },
      tabs: [tab(0, 'https://first.example', true), tab(1, 'https://second.example', true)],
    })
    // The sibling's tabs in the same session are never reopened for this agent.
    await persistAgentBrowserTabs(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
      owner: { agentId: s.siblingAgentId },
      tabs: [tab(0, 'https://sibling.example', true)],
    })

    const resumed = await resumeAgentBrowser(deps(prisma, calls, fakeCdp(BLANK, cdpCalls)), {
      organizationId: s.organizationId,
      agentId: s.agentId,
      principalUserId: null,
      threadId: s.threadId,
      teamId: s.teamId,
      userId: s.ownerUserId,
    })
    assert.equal(resumed.restoredTabs, 2)
    // The same persistent context, so the sign-ins are the ones it had.
    assert.deepEqual(calls, ['session:ctx-resume'])
    assert.deepEqual(cdpCalls, [
      'Page.navigate:https://first.example',
      'Target.createTarget:https://second.example',
      'close',
    ])

    const row = await prisma.cloudBrowserSession.findUniqueOrThrow({
      where: { id: resumed.sessionId },
      include: { browser: true },
    })
    assert.equal(row.runId, null)
    assert.equal(row.requestedByUserId, s.ownerUserId)
    assert.equal(row.browser.agentBrowserId, browser.id)
    assert.equal(row.browser.connectionId, s.connectionId)
    assert.equal(row.status, 'active')
    const settings = cloudBrowserSettings()
    // `startedAt` is the database's clock and `expiresAt` this process's, so
    // the idle window is asserted to the second rather than the millisecond.
    const idle = row.expiresAt.getTime() - row.startedAt.getTime()
    assert.ok(
      Math.abs(idle - settings.resumeIdleMs) < 5_000,
      `expected the idle TTL (${settings.resumeIdleMs}ms), got ${idle}ms`,
    )

    // Watching extends the window; the cap is the ordinary TTL from the start,
    // and never past the browser's own deadline.
    const later = new Date(row.startedAt.getTime() + 2 * 60 * 1000)
    await touchResumedSession(prisma, { sessionId: resumed.sessionId, now: later })
    let touched = await prisma.cloudBrowserSession.findUniqueOrThrow({
      where: { id: resumed.sessionId },
    })
    assert.equal(touched.expiresAt.getTime(), later.getTime() + settings.resumeIdleMs)
    const nearCap = new Date(row.startedAt.getTime() + settings.ttlMs - 1000)
    await touchResumedSession(prisma, { sessionId: resumed.sessionId, now: nearCap })
    touched = await prisma.cloudBrowserSession.findUniqueOrThrow({
      where: { id: resumed.sessionId },
    })
    assert.equal(
      touched.expiresAt.getTime(),
      Math.min(row.startedAt.getTime() + settings.ttlMs, row.browser.expiresAt.getTime()),
    )

    // Released — by the reaper, by hand, either way — the last state is written
    // first, as the session's own agent's tabs.
    const leaving = fakeCdp([{ url: 'https://gmail.example/inbox', title: 'Inbox' }], cdpCalls)
    const released = await releaseCloudBrowserSession(deps(prisma, calls, leaving), {
      sessionId: resumed.sessionId,
      releasedBy: 'reaper',
    })
    assert.equal(released, true)
    const after = await listAgentBrowserTabs(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
      owner: { agentId: s.agentId },
    })
    assert.deepEqual(after.map((t) => [t.url, t.title, t.screenshotDataUrl !== null]), [
      ['https://gmail.example/inbox', 'Inbox', true],
    ])
    const sibling = await listAgentBrowserTabs(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
      owner: { agentId: s.siblingAgentId },
    })
    assert.deepEqual(sibling.map((t) => t.url), ['https://sibling.example'])
    assert.ok(calls.some((call) => call.startsWith('end:')))
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a run’s browser is captured before every stop that did not capture it', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const browser = await teamSession(prisma, s, 'ctx-run')
    const openRun = async (log: string[]) => {
      const run = await prisma.run.create({ data: { agentId: s.agentId, threadId: s.threadId } })
      const opened = await openCloudBrowserSession(deps(prisma, log, fakeCdp([], log)), {
        organizationId: s.organizationId,
        runId: run.id,
        threadId: s.threadId,
        agentId: s.agentId,
        requestedByUserId: s.ownerUserId,
        teamId: s.teamId,
        encryptionSecret: 'test-auth-secret',
        originGate: { authenticatedOrigins: [], touchedAuthenticated: false, currentUrl: null },
        agentBrowser: {
          id: browser.id,
          connectionId: s.connectionId,
          browserbaseContextId: browser.browserbaseContextId,
          hasLogins: false,
        },
      })
      return { runId: run.id, sessionId: opened.sessionId }
    }

    // The idle reaper stopping a run's session: one log for the browser and
    // the provider, so the order is the order things happened in.
    const reaped: string[] = []
    const first = await openRun(reaped)
    const pages = fakeCdp([{ url: 'https://work.example/report', title: 'Report' }], reaped)
    // As the worker's first attach does: the opener holds the page its new
    // browser started on.
    await attachOwnedPage(prisma, { cdp: pages, sessionId: first.sessionId, claimUnheld: true })
    assert.equal(await releaseCloudBrowserSession(deps(prisma, reaped, pages), {
      sessionId: first.sessionId,
      releasedBy: 'reaper',
    }), true)
    const captured = reaped.indexOf('Page.captureScreenshot:')
    const ended = reaped.findIndex((entry) => entry.startsWith('end:'))
    assert.ok(captured >= 0, 'the stop must take a picture first')
    assert.ok(ended > captured, `the picture must come before the stop: ${reaped.join(', ')}`)
    const where = { organizationId: s.organizationId, agentBrowserId: browser.id, owner: { agentId: s.agentId } }
    assert.deepEqual((await listAgentBrowserTabs(prisma, where)).map((row) => row.url), ['https://work.example/report'])

    // A caller that captured over its own socket says so, and nothing dials.
    const closed: string[] = []
    const second = await openRun(closed)
    await releaseSessionsForRun(deps(prisma, closed, fakeCdp([{ url: 'https://x.example', title: 'X' }], closed)), {
      runId: second.runId,
      releasedBy: 'run_terminal',
      skipCapture: true,
    })
    assert.equal(closed.some((entry) => entry.startsWith('Page.captureScreenshot')), false)
    assert.ok(closed.some((entry) => entry.startsWith('end:')))
    assert.deepEqual((await listAgentBrowserTabs(prisma, where)).map((row) => row.url), ['https://work.example/report'])
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a private session carries no logins, saves nothing, and sits beside a team one', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const log: string[] = []
  try {
    const browser = await teamSession(prisma, s, 'ctx-beside')
    const run = await prisma.run.create({ data: { agentId: s.agentId, threadId: s.threadId } })
    type Store = { id: string; connectionId: string; browserbaseContextId: string; hasLogins: boolean }
    const open = (agentBrowser?: Store) =>
      openCloudBrowserSession(deps(prisma, log, fakeCdp([], log)), {
        organizationId: s.organizationId,
        runId: run.id,
        threadId: s.threadId,
        agentId: s.agentId,
        requestedByUserId: s.ownerUserId,
        teamId: s.teamId,
        encryptionSecret: 'test-auth-secret',
        originGate: { authenticatedOrigins: [], touchedAuthenticated: false, currentUrl: null },
        ...(agentBrowser ? { agentBrowser } : {}),
      })
    const throwaway = await open()
    // One of each kind at once: the team browser opens beside it.
    const team = await open({
      id: browser.id,
      connectionId: s.connectionId,
      browserbaseContextId: browser.browserbaseContextId,
      hasLogins: false,
    })
    const rows = await prisma.cloudBrowserSession.findMany({
      where: { id: { in: [throwaway.sessionId, team.sessionId] } },
      select: { id: true, sessionKind: true, browser: { select: { agentBrowserId: true, authenticated: true } } },
    })
    const byId = new Map(rows.map((row) => [row.id, row]))
    assert.deepEqual(byId.get(throwaway.sessionId), {
      id: throwaway.sessionId, sessionKind: 'private', browser: { agentBrowserId: null, authenticated: false },
    })
    assert.equal(byId.get(team.sessionId)?.sessionKind, 'team')
    // A second private browser in the same run is refused.
    await assert.rejects(open(), (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_SESSION_ALREADY_OPEN')

    // Its context is none: the provider opened it with no persistent context.
    assert.ok(log.includes('session:none'))
    // Stopping it takes no picture and writes no tabs or logins anywhere.
    const before = log.length
    const pages = fakeCdp([{ url: 'https://untrusted.example', title: 'Untrusted' }], log)
    assert.equal(await releaseCloudBrowserSession(deps(prisma, log, pages), {
      sessionId: throwaway.sessionId,
      releasedBy: 'reaper',
    }), true)
    assert.equal(log.slice(before).some((entry) => entry.startsWith('Page.captureScreenshot')), false)
    assert.equal(await prisma.agentBrowserTab.count({ where: { organizationId: s.organizationId } }), 0)
    assert.equal(await prisma.agentBrowserLogin.count({ where: { organizationId: s.organizationId } }), 0)
    assert.equal(await prisma.agentBrowser.count({ where: { organizationId: s.organizationId } }), 1)
    await releaseSessionsForRun(deps(prisma, log, fakeCdp([], log)), { runId: run.id, releasedBy: 'test', skipCapture: true })
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a team session with an unconfirmed login is seen by nobody until reset', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const stranger = await prisma.user.create({
      data: { displayName: 'Stranger', email: `stranger-${randomUUID()}@example.com` },
    })
    await createLocalBrowserMembers(prisma, [{ organizationId: s.organizationId, userId: stranger.id, role: 'member' }])
    const browser = await teamSession(prisma, s, 'ctx-audience')
    const { viewerMaySeeAgentBrowser } = await import('../src/agent-browser-access.js')
    const see = (viewerId: string) =>
      viewerMaySeeAgentBrowser(prisma, { agentBrowserId: browser.id, viewerId })

    // Nobody signed in: what the agent could see anyway.
    assert.equal(await see(stranger.id), true)

    // A login its signer confirmed for the whole team is the team's to see.
    await prisma.agentBrowserLogin.create({
      data: {
        agentBrowserId: browser.id,
        organizationId: s.organizationId,
        userId: s.ownerUserId,
        serviceHint: 'Docs',
        teamShareConfirmedAt: new Date(),
      },
    })
    assert.equal(await see(stranger.id), true)

    // One nobody confirmed has no audience, including its signer.
    await prisma.agentBrowserLogin.create({
      data: {
        agentBrowserId: browser.id,
        organizationId: s.organizationId,
        userId: s.ownerUserId,
        serviceHint: 'Mail',
      },
    })
    assert.equal(await see(s.ownerUserId), false)
    assert.equal(await see(stranger.id), false)
    await prisma.user.delete({ where: { id: stranger.id } }).catch(() => undefined)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})
