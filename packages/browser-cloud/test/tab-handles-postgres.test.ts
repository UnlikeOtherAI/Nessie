import { resumeFundedTestBrowser as resumeAgentBrowser } from './browser-funding-fixture.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import type { BrowserbaseClient } from '../src/browserbase-client.js'
import type { CdpClient } from '../src/cdp-client.js'
import { captureSessionTabs, listAgentBrowserTabs, persistAgentBrowserTabs } from '../src/agent-browser-tabs.js'
import { releaseCloudBrowserSession, type CloudBrowserDeps } from '../src/session-lifecycle.js'
import {
  attachOwnedPage,
  closeLiveTab,
  liveTabs,
  openLiveTab,
  readTabHandles,
  selectLiveTab,
} from '../src/tab-handles.js'

/**
 * The agent's tabs by opaque handle (step 5), against the real database and a
 * fake browser: handles never expose a target, a handle that is not this
 * browser's is a missing tab, a popup lands among the tabs of the browser that
 * opened it, and a tab comes back under its handle on the next run.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const HANDLE = /^tab_[a-z0-9]{8}$/

type FakePage = { targetId: string; url: string; title: string; openerId?: string }

/** A browser that keeps its pages and which one the client is attached to. */
const fakeBrowser = (initial: FakePage[]) => {
  const pages: FakePage[] = initial.map((page) => ({ ...page }))
  const calls: string[] = []
  let attached: string | null = null
  let next = 1
  const find = (targetId: string | undefined): FakePage => {
    const page = targetId ? pages.find((row) => row.targetId === targetId) : pages[0]
    if (!page) throw new Error('That browser tab is no longer open.')
    return page
  }
  const cdp: CdpClient = {
    call: async (method, params = {}, options) => {
      calls.push(`${method}:${String(params.targetId ?? params.url ?? '')}`)
      if (method === 'Target.createTarget') {
        const targetId = `target-new-${next++}`
        pages.push({ targetId, url: String(params.url ?? 'about:blank'), title: '' })
        return { targetId }
      }
      if (method === 'Target.closeTarget') {
        const index = pages.findIndex((row) => row.targetId === params.targetId)
        if (index >= 0) pages.splice(index, 1)
        if (attached === params.targetId) attached = null
        return { success: true }
      }
      if (method === 'Target.attachToTarget') return { sessionId: `session-${String(params.targetId)}` }
      if (method === 'Page.captureScreenshot') return { data: Buffer.from('jpeg').toString('base64') }
      if (method === 'Page.navigate' && options?.sessionId === undefined && attached) {
        find(attached).url = String(params.url)
      }
      return {}
    },
    pageSessionId: () => (attached ? `session-${attached}` : null),
    pageTargetId: () => attached,
    attachToPage: async (targetId) => {
      attached = find(targetId).targetId
      return `session-${attached}`
    },
    activatePage: async (targetId) => {
      attached = find(targetId).targetId
    },
    targets: async () => pages.map((page) => ({ ...page, type: 'page' })),
    close: () => undefined,
    closed: new Promise(() => undefined),
  }
  return {
    attached: () => attached,
    calls,
    cdp,
    pages,
    /** A page opened by one of the browser's own pages (`window.open`). */
    popup: (openerId: string, url: string) => {
      pages.push({ targetId: `target-popup-${next++}`, url, title: 'Popup', openerId })
    },
  }
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `tab handles ${suffix}` } })
  const owner = await prisma.user.create({ data: { displayName: 'Owner', email: `tabs-${suffix}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: owner.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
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
  const agent = (name: string) => prisma.agent.create({
    data: { name: `${name}-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const scout = await agent('scout')
  const clerk = await agent('clerk')
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      organizationId: null,
      scope: 'platform',
      projectId: randomUUID(),
      apiKeyRef: `secret_browserbase_${suffix}`,
      createdByUserId: owner.id,
    },
  })
  const store = await prisma.agentBrowser.create({
    data: {
      organizationId: organization.id,
      teamId: team.id,
      kind: 'team',
      connectionId: connection.id,
      browserbaseContextId: `ctx-${suffix}`,
    },
  })
  /** Scout's live browser on the team session, as a run's `browser_open` leaves it. */
  const liveSession = async () => {
    const run = await prisma.run.create({ data: { agentId: scout.id, threadId: thread.id } })
    const browser = await prisma.cloudBrowser.create({
      data: {
        organizationId: organization.id,
        connectionId: connection.id,
        agentBrowserId: store.id,
        sessionKind: 'team',
        status: 'active',
        browserbaseSessionId: `bb-${randomUUID()}`,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })
    return prisma.cloudBrowserSession.create({
      data: {
        organizationId: organization.id,
        browserId: browser.id,
        threadId: thread.id,
        runId: run.id,
        agentId: scout.id,
        sessionKind: 'team',
        status: 'active',
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })
  }
  return {
    clerk: clerk.id,
    liveSession,
    organizationId: organization.id,
    ownerId: owner.id,
    scout: scout.id,
    storeId: store.id,
    teamId: team.id,
    threadId: thread.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.cloudBrowserConnection.delete({ where: { id: connection.id } })
      await prisma.user.delete({ where: { id: owner.id } })
    },
  }
}

runDatabaseTest('tabs answer by opaque handle: list, open, select and close, never the last tab', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const session = await s.liveSession()
    const browser = fakeBrowser([
      { targetId: 'target-mail', url: 'https://mail.example/inbox', title: 'Inbox' },
      { targetId: 'target-docs', url: 'https://docs.example/plan', title: 'Plan' },
    ])
    await attachOwnedPage(prisma, { cdp: browser.cdp, sessionId: session.id, claimUnheld: true })
    const input = { cdp: browser.cdp, sessionId: session.id }

    const listed = await liveTabs(prisma, input)
    assert.deepEqual(listed.map((tab) => [tab.url, tab.selected]), [
      ['https://mail.example/inbox', true],
      ['https://docs.example/plan', false],
    ])
    for (const tab of listed) {
      assert.match(tab.handle, HANDLE)
      assert.ok(!tab.handle.includes(tab.targetId))
    }
    // Stable: listing again gives the same handles.
    assert.deepEqual((await liveTabs(prisma, input)).map((tab) => tab.handle), listed.map((tab) => tab.handle))
    const [mail, docs] = listed

    const opened = await openLiveTab(prisma, input)
    assert.match(opened.handle, HANDLE)
    assert.equal(browser.attached(), opened.targetId)
    assert.equal((await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: session.id } })).selectedTargetId,
      opened.targetId)

    assert.equal((await selectLiveTab(prisma, { ...input, handle: docs!.handle }))?.url, 'https://docs.example/plan')
    assert.equal(browser.attached(), 'target-docs')

    // Closing the selected tab moves to the first one left.
    const closed = await closeLiveTab(prisma, { ...input, handle: docs!.handle })
    assert.equal(closed.status, 'closed')
    assert.equal(browser.attached(), 'target-mail')
    assert.ok(browser.calls.includes('Target.closeTarget:target-docs'))
    const afterClose = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: session.id } })
    const map = readTabHandles(afterClose.tabHandles)
    assert.equal(map['target-docs'], undefined)

    assert.equal((await closeLiveTab(prisma, { ...input, handle: opened.handle })).status, 'closed')
    // The last tab stays: the browser needs a page, and browser_close ends it.
    assert.deepEqual(await closeLiveTab(prisma, { ...input, handle: mail!.handle }), { status: 'last' })
    assert.equal(browser.pages.length, 1)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('another owner’s handle is a missing tab; a popup joins the browser that opened it', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    // Clerk left a tab in the team session; its handle is real, but not this browser's.
    await persistAgentBrowserTabs(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: s.storeId,
      owner: { agentId: s.clerk },
      tabs: [{ position: 0, url: 'https://ledger.example', title: 'Ledger', screenshot: null, screenshotMime: null }],
    })
    const [clerkTab] = await listAgentBrowserTabs(prisma, {
      organizationId: s.organizationId, agentBrowserId: s.storeId, owner: { agentId: s.clerk },
    })
    assert.match(clerkTab!.handle, HANDLE)

    const session = await s.liveSession()
    const browser = fakeBrowser([{ targetId: 'target-report', url: 'https://work.example/report', title: 'Report' }])
    await attachOwnedPage(prisma, { cdp: browser.cdp, sessionId: session.id, claimUnheld: true })
    const input = { cdp: browser.cdp, sessionId: session.id }
    assert.equal(await selectLiveTab(prisma, { ...input, handle: clerkTab!.handle }), null)
    assert.deepEqual(await closeLiveTab(prisma, { ...input, handle: clerkTab!.handle }), { status: 'missing' })
    assert.equal(await selectLiveTab(prisma, { ...input, handle: 'tab_00000000' }), null)
    assert.equal(browser.attached(), 'target-report')

    browser.popup('target-report', 'https://work.example/print')
    const tabs = await liveTabs(prisma, input)
    assert.deepEqual(tabs.map((tab) => tab.url), ['https://work.example/report', 'https://work.example/print'])
    assert.match(tabs[1]!.handle, HANDLE)
    assert.notEqual(tabs[1]!.handle, clerkTab!.handle)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a tab comes back under its handle when the browser opens again', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const session = await s.liveSession()
    const before = fakeBrowser([
      { targetId: 'target-a', url: 'https://a.example/', title: 'A' },
      { targetId: 'target-b', url: 'https://b.example/', title: 'B' },
    ])
    await attachOwnedPage(prisma, { cdp: before.cdp, sessionId: session.id, claimUnheld: true })
    const handles = (await liveTabs(prisma, { cdp: before.cdp, sessionId: session.id })).map((tab) => tab.handle)

    // The capture saves each tab under the handle the agent knew.
    assert.equal(await captureSessionTabs(prisma, {
      cdp: before.cdp, encryptionSecret: 'test-auth-secret', sessionId: session.id,
    }), true)
    const saved = await listAgentBrowserTabs(prisma, {
      organizationId: s.organizationId, agentBrowserId: s.storeId, owner: { agentId: s.scout },
    })
    assert.deepEqual(saved.map((tab) => [tab.url, tab.handle]), [
      ['https://a.example/', handles[0]],
      ['https://b.example/', handles[1]],
    ])

    const client: BrowserbaseClient = {
      createSession: async () => ({ id: `bb-${randomUUID()}`, connectUrl: 'wss://connect.browserbase.com/x', status: 'RUNNING' }),
      endSession: async () => undefined,
      liveView: async () => ({ debuggerFullscreenUrl: 'https://x.browserbase.com/v', pages: [] }),
      createContext: async () => ({ id: `ctx-${randomUUID()}` }),
      deleteContext: async () => undefined,
    }
    const after = fakeBrowser([{ targetId: 'target-fresh', url: 'about:blank', title: '' }])
    const deps: CloudBrowserDeps = {
      prisma,
      resolveSecret: async () => 'bb-key',
      clientFactory: () => client,
      connect: async () => after.cdp,
      encryptionSecret: 'test-auth-secret',
    }
    await releaseCloudBrowserSession(deps, { sessionId: session.id, releasedBy: 'test', skipCapture: true })
    const resumed = await resumeAgentBrowser(deps, {
      organizationId: s.organizationId,
      agentId: s.scout,
      principalUserId: null,
      threadId: s.threadId,
      teamId: s.teamId,
      userId: s.ownerId,
    })
    assert.equal(resumed.restoredTabs, 2)
    const row = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: resumed.sessionId } })
    const map = readTabHandles(row.tabHandles)
    assert.equal(map['target-fresh'], handles[0])
    assert.equal(Object.values(map).sort().join(), [...handles].sort().join())
    assert.equal(row.selectedTargetId, 'target-fresh')
    const reopened = await liveTabs(prisma, { cdp: after.cdp, sessionId: resumed.sessionId })
    assert.deepEqual(reopened.map((tab) => tab.handle), handles)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})
