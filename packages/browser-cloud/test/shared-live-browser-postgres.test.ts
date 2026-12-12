import { openFundedTestBrowser as openCloudBrowserSession, resumeFundedTestBrowser as resumeAgentBrowser } from './browser-funding-fixture.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import type { BrowserbaseClient } from '../src/browserbase-client.js'
import type { CdpClient } from '../src/cdp-client.js'
import { captureSessionTabs, listAgentBrowserTabs } from '../src/agent-browser-tabs.js'
import {
  claimSessionControl,
  findLiveSessionsForRun,
  markSessionAuthenticated,
  releaseCloudBrowserSession,
  type CloudBrowserDeps,
} from '../src/session-lifecycle.js'
import {
  attachOwnedPage,
  closeLiveTab,
  liveTabs,
  openLiveTab,
  selectLiveTab,
  selectOwnedTarget,
} from '../src/tab-handles.js'
import { attachedPageChannel } from '../src/target-page.js'

/**
 * Several owners in one live browser at once (plan step 4), against the real
 * database and one fake browser that every owner's connection sees whole —
 * as Browserbase's does. What it pins: the second owner joins the store's
 * running browser rather than opening another; each owner drives, lists,
 * captures, selects and closes only its own tabs; a popup lands with its
 * opener's owner; commands from two connections interleave, each in order on
 * its own tab; money is one browser; a sign-in by one owner is a sign-in for
 * all; and the browser ends only when its last owner leaves.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Page = { targetId: string; url: string; title: string; openerId?: string }

/**
 * One live browser. Every connection sees every page; each keeps its own
 * attachment, and every command lands in one shared log in arrival order.
 */
const sharedBrowser = () => {
  const pages: Page[] = [{ targetId: 'page-0', url: 'about:blank', title: '' }]
  const log: string[] = []
  let next = 1
  const connect = (name: string): CdpClient => {
    let attached: string | null = null
    const find = (targetId: string | undefined) => {
      const page = targetId ? pages.find((row) => row.targetId === targetId) : pages[0]
      if (!page) throw new Error('That browser tab is no longer open.')
      return page
    }
    return {
      call: async (method, params = {}, options) => {
        const sessionId = options?.sessionId === undefined ? (attached ? `sess-${attached}` : null) : options.sessionId
        const target = sessionId ? sessionId.slice('sess-'.length) : String(params.targetId ?? '')
        log.push(`${name}:${method}:${target}`)
        // A beat between commands, so two connections' commands interleave.
        await new Promise((resolve) => setImmediate(resolve))
        if (method === 'Target.createTarget') {
          const targetId = `page-${next++}`
          pages.push({ targetId, url: String(params.url ?? 'about:blank'), title: '' })
          return { targetId }
        }
        if (method === 'Target.closeTarget') {
          const index = pages.findIndex((row) => row.targetId === params.targetId)
          if (index >= 0) pages.splice(index, 1)
          return { success: true }
        }
        if (method === 'Target.attachToTarget') return { sessionId: `sess-${String(params.targetId)}` }
        if (method === 'Page.navigate') find(target).url = String(params.url)
        if (method === 'Page.captureScreenshot') return { data: Buffer.from(`jpeg:${target}`).toString('base64') }
        return {}
      },
      pageSessionId: () => (attached ? `sess-${attached}` : null),
      pageTargetId: () => attached,
      attachToPage: async (targetId) => {
        attached = find(targetId).targetId
        return `sess-${attached}`
      },
      activatePage: async (targetId) => { attached = find(targetId).targetId },
      targets: async () => pages.map((page) => ({ ...page, type: 'page' })),
      close: () => undefined,
      closed: new Promise(() => undefined),
    }
  }
  return {
    connect,
    log,
    pages,
    /** A page opened by one of the browser's pages (`window.open`). */
    popup: (openerId: string, url: string) => {
      const targetId = `page-${next++}`
      pages.push({ targetId, url, title: 'Popup', openerId })
      return targetId
    },
  }
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `shared-${suffix}` } })
  const owner = await prisma.user.create({ data: { displayName: 'Owner', email: `shared-${suffix}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'owner', userId: owner.id } })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const channel = await prisma.channel.create({
    data: {
      label: 'Room', slug: `shared-${suffix.slice(0, 8)}`, organizationId: organization.id,
      projectId: project.id, teamId: team.id, visibility: 'public',
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
  const agent = (name: string) => prisma.agent.create({
    data: { name: `${name}-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const scout = await agent('scout')
  const clerk = await agent('clerk')
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      organizationId: null, scope: 'platform', projectId: randomUUID(),
      apiKeyRef: `secret_browserbase_${suffix}`, createdByUserId: owner.id,
    },
  })
  const store = await prisma.agentBrowser.create({
    data: {
      organizationId: organization.id, teamId: team.id, kind: 'team',
      connectionId: connection.id, browserbaseContextId: `ctx-${suffix}`,
    },
  })
  const runOf = (agentId: string) => prisma.run.create({ data: { agentId, threadId: thread.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
  // The owner's conversation with themselves: recognised by its participants.
  const self = await prisma.channel.create({
    data: {
      label: `self-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id,
      type: 'dm', visibility: 'private', members: { create: [{ userId: owner.id }] },
    },
  })
  const selfThread = await prisma.thread.create({ data: { channelId: self.id, title: 'general' } })
  return {
    selfThreadId: selfThread.id,
    clerk: clerk.id,
    connectionId: connection.id,
    organizationId: organization.id,
    ownerId: owner.id,
    runOf,
    scout: scout.id,
    store,
    teamId: team.id,
    threadId: thread.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.cloudBrowserConnection.delete({ where: { id: connection.id } })
      await prisma.user.delete({ where: { id: owner.id } })
    },
  }
}

type Seed = Awaited<ReturnType<typeof seed>>

const fixture = (prisma: PrismaClient) => {
  const provider: string[] = []
  const client: BrowserbaseClient = {
    createSession: async (input) => {
      provider.push(`create:keepAlive=${String(input.keepAlive)}`)
      return { id: `bb-${randomUUID()}`, connectUrl: 'wss://connect.browserbase.com/shared', status: 'RUNNING' }
    },
    endSession: async (id) => { provider.push(`end:${id}`) },
    liveView: async () => ({ debuggerFullscreenUrl: 'https://x.browserbase.com/v', pages: [] }),
    createContext: async () => ({ id: `ctx-${randomUUID()}` }),
    deleteContext: async () => undefined,
  }
  const browser = sharedBrowser()
  const deps: CloudBrowserDeps = {
    prisma,
    resolveSecret: async () => 'bb-key',
    clientFactory: () => client,
    connect: async () => browser.connect('release'),
    encryptionSecret: 'test-auth-secret',
  }
  return { browser, deps, provider }
}

/** A run's `browser_open` on the team session. */
const openFor = (deps: CloudBrowserDeps, s: Seed, input: { agentId: string; runId: string }) =>
  openCloudBrowserSession(deps, {
    organizationId: s.organizationId,
    runId: input.runId,
    threadId: s.threadId,
    agentId: input.agentId,
    requestedByUserId: s.ownerId,
    teamId: s.teamId,
    encryptionSecret: 'test-auth-secret',
    originGate: { authenticatedOrigins: [], touchedAuthenticated: false, currentUrl: null },
    agentBrowser: {
      id: s.store.id,
      connectionId: s.connectionId,
      browserbaseContextId: s.store.browserbaseContextId,
      hasLogins: false,
      viewport: { width: 1280, height: 800 },
    },
  })

runDatabaseTest('two owners share one live browser and neither reaches the other’s tabs', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const { browser, deps, provider } = fixture(prisma)
    const scoutRun = await s.runOf(s.scout)
    const clerkRun = await s.runOf(s.clerk)
    const scout = await openFor(deps, s, { agentId: s.scout, runId: scoutRun.id })
    const clerk = await openFor(deps, s, { agentId: s.clerk, runId: clerkRun.id })

    // One browser, one provider session, kept alive for whoever stays.
    assert.equal(scout.joined, false)
    assert.equal(clerk.joined, true)
    assert.equal(clerk.browserId, scout.browserId)
    assert.deepEqual(provider, ['create:keepAlive=true'])
    assert.equal(await prisma.cloudBrowser.count({ where: { organizationId: s.organizationId } }), 1)

    // Each connection attaches to a tab of its own: the opener to the page
    // the browser started on, the joiner to a new one.
    const a = browser.connect('scout')
    const b = browser.connect('clerk')
    assert.equal(await attachOwnedPage(prisma, { cdp: a, sessionId: scout.sessionId, claimUnheld: true }), 'page-0')
    const clerkPage = await attachOwnedPage(prisma, { cdp: b, sessionId: clerk.sessionId })
    assert.notEqual(clerkPage, 'page-0')

    // Commands from both interleave, each in order on its own tab.
    await Promise.all([
      (async () => {
        await attachedPageChannel(a).call('Page.navigate', { url: 'https://scout.example/one' })
        await attachedPageChannel(a).call('Page.navigate', { url: 'https://scout.example/two' })
      })(),
      (async () => {
        await attachedPageChannel(b).call('Page.navigate', { url: 'https://clerk.example/one' })
        await attachedPageChannel(b).call('Page.navigate', { url: 'https://clerk.example/two' })
      })(),
    ])
    const navigations = browser.log.filter((entry) => entry.includes('Page.navigate'))
    assert.deepEqual(navigations, [
      'scout:Page.navigate:page-0',
      'clerk:Page.navigate:' + clerkPage,
      'scout:Page.navigate:page-0',
      'clerk:Page.navigate:' + clerkPage,
    ])
    assert.equal(browser.pages.find((page) => page.targetId === 'page-0')?.url, 'https://scout.example/two')
    assert.equal(browser.pages.find((page) => page.targetId === clerkPage)?.url, 'https://clerk.example/two')

    // Enumeration: each lists only its own.
    const scoutTabs = await liveTabs(prisma, { cdp: a, sessionId: scout.sessionId })
    const clerkTabs = await liveTabs(prisma, { cdp: b, sessionId: clerk.sessionId })
    assert.deepEqual(scoutTabs.map((tab) => tab.targetId), ['page-0'])
    assert.deepEqual(clerkTabs.map((tab) => tab.targetId), [clerkPage])

    // Select, close, switch and attach by the other's handle or target: missing.
    const clerkHandle = clerkTabs[0]!.handle
    assert.equal(await selectLiveTab(prisma, { cdp: a, sessionId: scout.sessionId, handle: clerkHandle }), null)
    assert.deepEqual(await closeLiveTab(prisma, { cdp: a, sessionId: scout.sessionId, handle: clerkHandle }), { status: 'missing' })
    assert.equal(await selectOwnedTarget(prisma, { cdp: a, sessionId: scout.sessionId, targetId: clerkPage }), false)
    assert.equal(await attachOwnedPage(prisma, { cdp: a, sessionId: scout.sessionId, targetId: clerkPage }), 'page-0')
    assert.ok(browser.pages.some((page) => page.targetId === clerkPage), 'the clerk’s tab is still open')

    const targetsOf = async (cdp: CdpClient, sessionId: string) =>
      (await liveTabs(prisma, { cdp, sessionId })).map((tab) => tab.targetId)
    // A popup lands with its opener's owner.
    const popup = browser.popup(clerkPage, 'https://clerk.example/print')
    assert.deepEqual(await targetsOf(b, clerk.sessionId), [clerkPage, popup])
    assert.deepEqual((await liveTabs(prisma, { cdp: a, sessionId: scout.sessionId })).map((tab) => tab.targetId), ['page-0'])

    // A new tab is its opener's alone.
    const opened = await openLiveTab(prisma, { cdp: a, sessionId: scout.sessionId })
    assert.deepEqual(await targetsOf(b, clerk.sessionId), [clerkPage, popup])
    await closeLiveTab(prisma, { cdp: a, sessionId: scout.sessionId, handle: opened.handle })

    // Capture saves each owner's own tabs only.
    const encryptionSecret = 'test-auth-secret'
    assert.equal(await captureSessionTabs(prisma, { cdp: a, encryptionSecret, sessionId: scout.sessionId }), true)
    assert.equal(await captureSessionTabs(prisma, { cdp: b, encryptionSecret, sessionId: clerk.sessionId }), true)
    const saved = async (agentId: string) => (await listAgentBrowserTabs(prisma, {
      organizationId: s.organizationId, agentBrowserId: s.store.id, owner: { agentId },
    })).map((tab) => tab.url)
    assert.deepEqual(await saved(s.scout), ['https://scout.example/two'])
    assert.deepEqual(await saved(s.clerk), ['https://clerk.example/two', 'https://clerk.example/print'])

    // The clerk leaves: its tabs close, the browser stays up for the scout.
    assert.equal(await releaseCloudBrowserSession(deps, { sessionId: clerk.sessionId, releasedBy: 'tool', skipCapture: true }), true)
    assert.deepEqual(browser.pages.map((page) => page.targetId), ['page-0'])
    assert.equal((await prisma.cloudBrowser.findUniqueOrThrow({ where: { id: scout.browserId } })).status, 'active')
    assert.deepEqual(provider, ['create:keepAlive=true'])

    // The last owner leaving ends it, once.
    assert.equal(await releaseCloudBrowserSession(deps, { sessionId: scout.sessionId, releasedBy: 'tool', skipCapture: true }), true)
    assert.equal(provider.filter((entry) => entry.startsWith('end:')).length, 1)
    assert.equal((await prisma.cloudBrowser.findUniqueOrThrow({ where: { id: scout.browserId } })).status, 'released')
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a sign-in by one owner is a sign-in for every owner of the browser', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const { deps } = fixture(prisma)
    const scoutRun = await s.runOf(s.scout)
    const clerkRun = await s.runOf(s.clerk)
    const scout = await openFor(deps, s, { agentId: s.scout, runId: scoutRun.id })
    await openFor(deps, s, { agentId: s.clerk, runId: clerkRun.id })
    const flags = async () => [
      ...(await findLiveSessionsForRun(prisma, scoutRun.id)),
      ...(await findLiveSessionsForRun(prisma, clerkRun.id)),
    ].map((row) => row.authenticated)
    assert.deepEqual(await flags(), [false, false])

    // Something one owner did signed the shared jar in.
    await markSessionAuthenticated(prisma, scout.sessionId)
    assert.deepEqual(await flags(), [true, true])
    // Neither owner can claim the controls of a team session's agent browser
    // outside a private home — signing in there is the person's direct use.
    assert.equal(await claimSessionControl(prisma, { sessionId: scout.sessionId, userId: s.ownerId }), false)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a person signs in beside an agent in one browser, and the agent’s run reads the sign-in', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const { browser, deps, provider } = fixture(prisma)
    const scoutRun = await s.runOf(s.scout)
    const scout = await openFor(deps, s, { agentId: s.scout, runId: scoutRun.id })
    const a = browser.connect('scout')
    await attachOwnedPage(prisma, { cdp: a, sessionId: scout.sessionId, claimUnheld: true })
    await attachedPageChannel(a).call('Page.navigate', { url: 'https://scout.example/report' })

    // The person opens the team session from their conversation with
    // themselves: they join the scout's browser, in a tab of their own.
    const person = await resumeAgentBrowser({ ...deps, connect: async () => browser.connect('person') }, {
      organizationId: s.organizationId,
      agentId: null,
      principalUserId: null,
      threadId: s.selfThreadId,
      teamId: s.teamId,
      userId: s.ownerId,
      homepage: 'https://start.example/',
    })
    assert.equal(person.joined, true)
    assert.deepEqual(provider, ['create:keepAlive=true'])
    const personConnection = browser.connect('person')
    const personTabs = await liveTabs(prisma, { cdp: personConnection, sessionId: person.sessionId })
    assert.deepEqual(personTabs.map((tab) => tab.url), ['https://start.example/'])
    assert.deepEqual((await liveTabs(prisma, { cdp: a, sessionId: scout.sessionId })).map((tab) => tab.url),
      ['https://scout.example/report'])

    // Taking the controls of their own tabs is a sign-in, confirmed for the
    // team; the browser's flag carries it to the agent's run at once.
    assert.deepEqual((await findLiveSessionsForRun(prisma, scoutRun.id)).map((row) => row.authenticated), [false])
    assert.equal(await claimSessionControl(prisma, {
      sessionId: person.sessionId, userId: s.ownerId, teamId: s.teamId, sharedWithTeamConfirmed: true,
    }), true)
    assert.deepEqual((await findLiveSessionsForRun(prisma, scoutRun.id)).map((row) => row.authenticated), [true])
    // The agent's lease is untouched: the person drives only their own tabs.
    const scoutRow = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: scout.sessionId } })
    assert.equal(scoutRow.controlledByUserId, null)

    // Done in the person's browser: their tab closes, the agent carries on.
    assert.equal(await releaseCloudBrowserSession(deps, { sessionId: person.sessionId, releasedBy: 'viewer_done' }), true)
    assert.deepEqual(browser.pages.map((page) => page.url), ['https://scout.example/report'])
    assert.equal((await prisma.cloudBrowser.findUniqueOrThrow({ where: { id: scout.browserId } })).status, 'active')
    assert.equal(provider.filter((entry) => entry.startsWith('end:')).length, 0)
    await releaseCloudBrowserSession(deps, { sessionId: scout.sessionId, releasedBy: 'run_terminal', skipCapture: true })
    assert.equal(provider.filter((entry) => entry.startsWith('end:')).length, 1)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})
