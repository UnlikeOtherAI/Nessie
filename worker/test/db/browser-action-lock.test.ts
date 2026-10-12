import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { PrismaClient } from '@prisma/client'
import type { CdpClient } from '@nessie/browser-cloud'
import { BROWSER_ACT_TOOL_ID, BROWSER_CONTROL_TOOL_ID } from '@nessie/runtime'

import { cloudBrowserTool } from '../../src/run/browser-cloud/browser-tools.js'
import type { BrowserToolContext } from '../../src/run/browser-cloud/browser-tool-access.js'
import {
  acquireCdp,
  registerSession,
  releaseCdp,
} from '../../src/run/browser-cloud/session-pool.js'
import { runDatabaseTest } from './support.js'

const STORAGE_PATH = join(tmpdir(), `nessie-browser-images-${randomUUID()}`)
process.env.NESSIE_STORAGE_PROVIDER = 'filesystem'
process.env.NESSIE_STORAGE_LOCAL_PATH = STORAGE_PATH

runDatabaseTest('browser navigation saves its origin gate without waiting on its own row lock', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `browser-lock-${randomUUID()}` } })
  const user = await prisma.user.create({
    data: { email: `browser-lock-${randomUUID()}@example.test`, displayName: 'Fixture owner' },
  })
  let sessionId: string | undefined
  try {
    const project = await prisma.project.create({ data: { name: 'Fixture', organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: 'Fixture', projectId: project.id } })
    const channel = await prisma.channel.create({
      data: { label: 'Fixture', slug: `fixture-${randomUUID()}`, organizationId: organization.id,
        projectId: project.id, teamId: team.id },
    })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: { name: 'Fixture', organizationId: organization.id } })
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id } })
    const connection = await prisma.cloudBrowserConnection.create({
      data: { organizationId: organization.id, scope: 'organization',
        createdByUserId: user.id, apiKeyRef: 'fixture-not-a-secret' },
    })
    const before = 'https://docs.example.test/before'
    const after = 'https://docs.example.test/after'
    const gate = { authenticatedOrigins: [], currentUrl: before, touchedAuthenticated: false }
    const browser = await prisma.cloudBrowser.create({
      data: {
        sessionKind: 'private', organizationId: organization.id, connectionId: connection.id, status: 'active',
        expiresAt: new Date(Date.now() + 60_000) },
    })
    const session = await prisma.cloudBrowserSession.create({
      data: {
        sessionKind: 'private', organizationId: organization.id, browserId: browser.id, runId: run.id,
        agentId: agent.id, threadId: thread.id, status: 'active',
        expiresAt: new Date(Date.now() + 60_000), originGate: gate,
        // The page its first attach held.
        tabHandles: { 'fixture-target': 'tab_fixture1' }, selectedTargetId: 'fixture-target' },
    })
    sessionId = session.id
    let url = before
    let gestures = 0
    const cdp: CdpClient = {
      call: async (method, params = {}) => {
        if (method === 'Page.navigate') {
          gestures += 1
          url = String(params['url'])
        }
        if (method === 'Page.getNavigationHistory') return { currentIndex: 0, entries: [{ url, title: 'Fixture' }] }
        if (method === 'Accessibility.getFullAXTree') return { nodes: [] }
        if (method === 'Page.captureScreenshot') return { data:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cWZkAAAAASUVORK5CYII=' }
        return {}
      },
      activatePage: async () => undefined,
      attachToPage: async () => 'fixture-page', pageSessionId: () => 'fixture-page',
      targets: async () => [{ targetId: 'fixture-target', type: 'page', title: 'Fixture', url }],
      close: () => undefined, closed: new Promise(() => undefined),
    }
    registerSession(session.id, 'wss://fixture.example.test', {
      ...gate, authenticatedOrigins: new Set(),
    })
    await acquireCdp({ prisma, connect: async () => cdp }, session.id)
    const context = { agentId: agent.id, cloudBrowser: { prisma }, run,
      toolCallId: randomUUID(),
      channel: { id: channel.id, organizationId: organization.id },
      actorContext: { actionContext: { requestId: randomUUID(), effectiveUserId: user.id },
        actor: { actorId: user.id, actorType: 'user', roles: ['member'] },
        tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
      },
    } as unknown as BrowserToolContext

    const result = await cloudBrowserTool(BROWSER_ACT_TOOL_ID, { action: 'navigate', url: after }, context)
    assert.equal(result?.success, true)
    assert.equal(gestures, 1, 'a completed browser gesture is never replayed')
    const saved = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: session.id } })
    // The gate keeps the page's origin, never its address.
    assert.deepEqual(saved.originGate, { ...gate, currentUrl: new URL(after).origin })

    const commonUrl = 'https://common.example.test/after'
    const common = await cloudBrowserTool(BROWSER_CONTROL_TOOL_ID, {
      request: { version: 1, method: 'tab.goto', tabId: 'tab_fixture1', params: { url: commonUrl } },
    }, context)
    assert.equal(common?.success, true, common?.output)
    assert.equal(gestures, 2)
    const commonSaved = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: session.id } })
    assert.deepEqual(commonSaved.originGate, { ...gate, currentUrl: new URL(commonUrl).origin })

    const screenshot = await cloudBrowserTool(BROWSER_CONTROL_TOOL_ID, {
      request: { version: 1, method: 'tab.screenshot', tabId: 'tab_fixture1', params: {} },
    }, context)
    assert.equal(screenshot?.success, true, screenshot?.output)
    assert.equal(screenshot?.imageRefs?.length, 1, 'one native capture produces one model image')
    assert.ok(!screenshot?.output.includes('iVBOR'), 'base64 bytes never enter model text')
    const kept = await prisma.attachment.findUniqueOrThrow({ where: { id: screenshot!.imageRefs![0]!.attachmentId } })
    assert.equal(kept.uploaderId, user.id)
    assert.equal(kept.organizationId, organization.id)
    assert.equal(kept.mime, 'image/png')

    await prisma.cloudBrowserSession.update({
      where: { id: session.id }, data: { controlledByUserId: user.id, controlClaimedAt: new Date() },
    })
    const denied = await cloudBrowserTool(BROWSER_ACT_TOOL_ID, { action: 'navigate', url: before }, context)
    assert.equal(denied?.success, false)
    assert.equal(gestures, 2, 'taking control still prevents agent gestures')
  } finally {
    if (sessionId) releaseCdp(sessionId)
    await prisma.storageUsageEvent.deleteMany({ where: { organizationId: organization.id } })
    await prisma.attachment.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
    await rm(STORAGE_PATH, { recursive: true, force: true })
  }
})
