import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createLocalBrowserMembers } from './local-browser-members.js'
import type { BrowserbaseClient } from '../src/browserbase-client.js'
import type { CdpClient } from '../src/cdp-client.js'
import { type CapturedTab } from '../src/agent-browser-tabs.js'
import { type CloudBrowserDeps } from '../src/session-lifecycle.js'

/**
 * What survives a session: each owner's tabs, as a set; a resume that opens
 * the same browser on the same account with no run and the idle TTL; the idle
 * window moving while somebody watches and stopping at the cap; and the last
 * state written before every stop. All storage- or money-level, none provable
 * on a stub.
 */
export const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

export const seed = async (prisma: PrismaClient) => {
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
export const teamSession = (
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

export const fakeClient = (calls: string[]): BrowserbaseClient => ({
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
export const fakeCdp = (pages: Array<{ url: string; title: string }>, calls: string[]): CdpClient => {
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
export const BLANK = [{ url: 'about:blank', title: '' }]

export const deps = (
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

export const tab = (position: number, url: string, picture: boolean): CapturedTab => ({
  position,
  url,
  title: `Title ${position}`,
  screenshot: picture ? Uint8Array.from(Buffer.from(`shot-${position}`)) : null,
  screenshotMime: picture ? 'image/jpeg' : null,
})
