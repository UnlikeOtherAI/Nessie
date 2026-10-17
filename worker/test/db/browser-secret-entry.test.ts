import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { sealSecureEntry, type CdpClient } from '@nessie/browser-cloud'
import {
  BROWSER_DOWNLOAD_TOOL_ID,
  BROWSER_OBSERVE_TOOL_ID,
  BROWSER_SECRET_FILL_TOOL_ID,
  BROWSER_SECRET_REQUEST_TOOL_ID,
} from '@nessie/runtime'
import { AgentCardSpecSchema, detectSecrets } from '@nessie/schemas'
import { createAgentRecord } from '@nessie/team-admin'

import { cloudBrowserTool } from '../../src/run/browser-cloud/browser-tools.js'
import { acquireCdp, registerSession, releaseCdp } from '../../src/run/browser-cloud/session-pool.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { RunContext } from '../../src/run/execute/types.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'

/**
 * `browser_secret_request` and `browser_secret_fill` against real rows and a
 * scripted page (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md):
 * every refusal the request makes, the server-written card that parks its run,
 * every check the fill makes before it types — counted, with the third
 * burning the entry — the one entry it types, what an observation of that
 * page then returns, and `browser_download` refusing the document the value
 * went into. A real Chrome walks the same verbs in `secure-entry-chrome.test.ts`.
 */

const RING = { activeVersion: 'secret-entry-db', keys: { 'secret-entry-db': 'secret-entry-db-root-material' } }
const ORIGIN = 'https://shop.example'

/** What the scripted page is: its address and loader, its DOM, its accessibility tree. */
type Page = {
  url: string
  loaderId: string
  field: { localName: string; type: string; frameUrl?: string }
  axText: string
}

const fakePage = (page: Page) => {
  const inserted: string[] = []
  const cdp: CdpClient = {
    call: async (method, params = {}) => {
      if (method === 'Page.getFrameTree') {
        return { frameTree: { frame: { id: 'main', loaderId: page.loaderId, url: page.url } } }
      }
      if (method === 'DOM.getDocument') {
        const field = { nodeType: 1, backendNodeId: 7, localName: page.field.localName, attributes: ['type', page.field.type] }
        const holder = page.field.frameUrl
          ? { nodeType: 1, localName: 'iframe', backendNodeId: 6,
            contentDocument: { nodeType: 9, documentURL: page.field.frameUrl, backendNodeId: 5, children: [field] } }
          : field
        return { root: { nodeType: 9, documentURL: page.url, backendNodeId: 1, children: [holder] } }
      }
      if (method === 'Input.insertText') inserted.push(String(params.text))
      if (method === 'Accessibility.getFullAXTree') {
        return { nodes: [{ backendDOMNodeId: 9, role: { value: 'StaticText' }, name: { value: page.axText } }] }
      }
      if (method === 'Page.getNavigationHistory') return { currentIndex: 0, entries: [{ url: page.url, title: 'Shop' }] }
      return {}
    },
    activatePage: async () => undefined,
    attachToPage: async () => 'page-session',
    pageSessionId: () => 'page-session',
    targets: async () => [{ targetId: 'target-1', type: 'page', title: 'Shop', url: page.url }],
    close: () => undefined,
    closed: new Promise(() => undefined),
  }
  return { cdp, inserted }
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({ data: { displayName: 'Owner', email: `secret-entry-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `secret-entry-${suffix}` } })
  await prisma.organizationPrincipal.create({ data: { organizationId: organization.id, userId: owner.id } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'owner', userId: owner.id } })
  const project = await prisma.project.create({ data: { name: `project-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
  // A private agent and its home: the one-person DM `isPrivateBrowserHome` accepts.
  const agent = await createAgentRecord(prisma, {
    name: 'Scout', organizationId: organization.id, ownerUserId: owner.id, role: 'researcher',
    teamId: team.id, visibility: 'private',
  })
  const home = await prisma.channel.findUniqueOrThrow({
    where: { id: agent.homeChannelId! }, select: { id: true, threads: { select: { id: true } } },
  })
  const homeThreadId = home.threads[0]!.id
  const room = await prisma.channel.create({
    data: {
      label: `room-${suffix}`, slug: `room-${suffix.slice(0, 8)}`, organizationId: organization.id,
      projectId: project.id, teamId: team.id, visibility: 'public',
    },
  })
  const roomThread = await prisma.thread.create({ data: { channelId: room.id, title: 'general' } })
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      apiKeyRef: `secret_browserbase_${suffix}`, createdByUserId: owner.id, organizationId: organization.id,
      projectId: 'company', scope: 'organization',
    },
  })
  const personal = await prisma.agentBrowser.create({
    data: {
      browserbaseContextId: `ctx-p-${suffix}`, connectionId: connection.id, kind: 'personal',
      organizationId: organization.id, principalUserId: owner.id, teamId: team.id,
    },
  })
  const teamStore = await prisma.agentBrowser.create({
    data: {
      browserbaseContextId: `ctx-t-${suffix}`, connectionId: connection.id, kind: 'team',
      organizationId: organization.id, teamId: team.id,
    },
  })
  /** A run of the agent in a thread, holding one live browser of the given kind. */
  const runWithBrowser = async (input: { kind: 'personal' | 'team' | 'private'; threadId: string }) => {
    const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: input.threadId } })
    const store = input.kind === 'personal' ? personal.id : input.kind === 'team' ? teamStore.id : null
    const browser = await prisma.cloudBrowser.create({
      data: {
        agentBrowserId: store, connectionId: connection.id, expiresAt: new Date(Date.now() + 600_000),
        organizationId: organization.id, sessionKind: input.kind, status: 'active', browserbaseSessionId: `bb-${randomUUID()}`,
      },
    })
    const session = await prisma.cloudBrowserSession.create({
      data: {
        agentId: agent.id, browserId: browser.id, expiresAt: new Date(Date.now() + 600_000),
        organizationId: organization.id, runId: run.id, sessionKind: input.kind, status: 'active',
        threadId: input.threadId, tabHandles: { 'target-1': 'tab_aaaaaaaa' }, selectedTargetId: 'target-1',
        originGate: { authenticatedOrigins: [], currentUrl: null, touchedAuthenticated: false },
      },
    })
    return { run, session }
  }
  const cleanup = async () => {
    await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: owner.id } })
  }
  return {
    agent, cleanup, home, homeThreadId, organization, owner, personal, project, room, roomThread, runWithBrowser,
    team, teamStore,
  }
}

type Seed = Awaited<ReturnType<typeof seed>>

/** The agent's turn as the loop dispatches it, for the run that holds `session`. */
const contextFor = (
  prisma: PrismaClient,
  s: Seed,
  input: { channelId: string; interactive?: boolean; runId: string; threadId: string },
): BuiltinToolRuntimeContext => {
  const consumedSources = createConsumedSourceSink()
  const runContext: RunContext = {
    agent: {
      agentKind: 'shared', effort: 'medium', executionMode: 'inference', id: s.agent.id, model: null, name: 'Scout',
      ownerUserId: s.owner.id, parentAgentId: null, provider: null, systemPrompt: null, visibility: 'private',
    },
    boundAgentIds: [],
    channel: {
      dmKey: null, id: input.channelId, organizationId: s.organization.id, projectId: s.project.id,
      systemChannelType: null, teamId: s.team.id, visibility: 'private',
    },
    consumedSources,
    run: { createdAt: new Date(), id: input.runId, replyPlacement: null, threadId: input.threadId },
    task: { id: randomUUID() },
  } as unknown as RunContext
  return {
    actorContext: {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: s.owner.id, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId: s.organization.id, teamId: s.team.id },
    },
    agentId: s.agent.id,
    agentIdentity: { ownerUserId: s.owner.id, visibility: 'private' },
    agentKind: 'shared',
    channel: { id: input.channelId, organizationId: s.organization.id, systemChannelType: null },
    cloudBrowser: { encryptionSecret: RING, prisma, resolveSecret: async () => 'bb-key' },
    consumedSources,
    ledgerIdentity: null,
    prisma,
    realtimeTransport: { publishWs: async () => undefined },
    run: {
      id: input.runId, interactive: input.interactive ?? true, messageId: randomUUID(),
      originatingUserId: s.owner.id, threadId: input.threadId,
    },
    runContext,
    toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
}

/** The worker's socket to the session, scripted: what `acquireCdp` hands every verb. */
const drive = async (prisma: PrismaClient, sessionId: string, cdp: CdpClient) => {
  registerSession(sessionId, 'wss://connect.browserbase.com/secret-entry-test')
  await acquireCdp({ connect: async () => cdp, prisma }, sessionId)
}

/** As the press writes it: a card, and the value sealed beside it. */
const pressed = async (
  prisma: PrismaClient,
  s: Seed,
  input: { agentBrowserId: string; agentId?: string; expiresAt?: Date; runId: string; threadId: string; value: string },
) => {
  const message = await prisma.message.create({
    data: { agentId: s.agent.id, content: 'Password for shop.example', role: 'assistant', threadId: input.threadId },
  })
  const card = await prisma.agentCard.create({
    data: {
      agentId: s.agent.id, channelId: s.home.id, messageId: message.id, organizationId: s.organization.id,
      respondentUserIds: [s.owner.id], runId: input.runId, spec: { schemaVersion: 1 }, threadId: input.threadId,
    },
  })
  const sealed = sealSecureEntry(RING, input.value)
  return prisma.browserSecretFill.create({
    data: {
      agentBrowserId: input.agentBrowserId, agentId: input.agentId ?? s.agent.id, cardId: card.id,
      expiresAt: input.expiresAt ?? new Date(Date.now() + 15 * 60_000), keyVersion: sealed.keyVersion,
      organizationId: s.organization.id, origin: ORIGIN, requestedByUserId: s.owner.id, sealedValue: sealed.sealedValue,
    },
  })
}

/**
 * A canary the structural secret scanner does not match — it would mask about
 * half of all `Canary-<uuid>` values in a tool result on its own — so what is
 * asserted is the scrub.
 */
const unflaggedCanary = (): string => {
  for (;;) {
    const value = `Canary-${randomUUID()}`
    if (detectSecrets(`You typed: ${value}`).length === 0) return value
  }
}

const passwordPage = (overrides: Partial<Page> = {}): Page => ({
  axText: 'Sign in to the shop',
  field: { localName: 'input', type: 'password' },
  loaderId: 'L-1',
  url: `${ORIGIN}/login`,
  ...overrides,
})

runDatabaseTest('the request refuses what a secure entry cannot be, and posts nothing', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const ask = (context: BuiltinToolRuntimeContext, nodeId = 7) =>
    cloudBrowserTool(BROWSER_SECRET_REQUEST_TOOL_ID, { label: 'Shop password', nodeId }, context)

  const homeRun = await s.runWithBrowser({ kind: 'personal', threadId: s.homeThreadId })
  const home = (overrides: { interactive?: boolean } = {}) => contextFor(prisma, s, {
    channelId: s.home.id, runId: homeRun.run.id, threadId: s.homeThreadId, ...overrides,
  })
  const cases: Array<{ page: Page; expect: RegExp }> = [
    { page: passwordPage({ url: 'http://shop.example/login' }), expect: /only into an https page/u },
    { page: passwordPage({ field: { localName: 'input', type: 'text' } }), expect: /Only a password field takes a secure entry/u },
    { page: passwordPage({ field: { localName: 'input', type: 'password', frameUrl: 'https://login.other.example/f' } }),
      expect: /inside a frame from another site/u },
  ]
  for (const { page, expect } of cases) {
    releaseCdp(homeRun.session.id)
    await drive(prisma, homeRun.session.id, fakePage(page).cdp)
    const refused = await ask(home())
    assert.equal(refused?.success, false)
    assert.match(refused?.output ?? '', expect)
  }
  const missing = await ask(home(), 99)
  assert.match(missing?.output ?? '', /not in this page’s own document/u)

  // Nobody is here to type it: an unattended run.
  const unattended = await ask(home({ interactive: false }))
  assert.match(unattended?.output ?? '', /Nobody is here to type a password/u)

  // The team browser in a shared room: a password is one person's.
  const roomRun = await s.runWithBrowser({ kind: 'team', threadId: s.roomThread.id })
  await drive(prisma, roomRun.session.id, fakePage(passwordPage()).cdp)
  const shared = await ask(contextFor(prisma, s, {
    channelId: s.room.id, runId: roomRun.run.id, threadId: s.roomThread.id,
  }))
  assert.match(shared?.output ?? '', /team browser in a shared conversation/u)

  // A throwaway browser keeps no sign-in, so there is no store to name.
  const privateRun = await s.runWithBrowser({ kind: 'private', threadId: s.homeThreadId })
  await drive(prisma, privateRun.session.id, fakePage(passwordPage()).cdp)
  const throwaway = await ask(contextFor(prisma, s, {
    channelId: s.home.id, runId: privateRun.run.id, threadId: s.homeThreadId,
  }))
  assert.match(throwaway?.output ?? '', /throwaway browser keeps no sign-in/u)

  assert.equal(await prisma.agentCard.count({ where: { organizationId: s.organization.id } }), 0)
  for (const run of [homeRun, roomRun, privateRun]) releaseCdp(run.session.id)
})

runDatabaseTest('the request posts the server-written card for the requester and parks the run on it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const { run, session } = await s.runWithBrowser({ kind: 'personal', threadId: s.homeThreadId })
  await drive(prisma, session.id, fakePage(passwordPage()).cdp)
  t.after(() => releaseCdp(session.id))

  const result = await cloudBrowserTool(
    BROWSER_SECRET_REQUEST_TOOL_ID,
    { label: 'Shop password', nodeId: 7 },
    contextFor(prisma, s, { channelId: s.home.id, runId: run.id, threadId: s.homeThreadId }),
  )
  assert.equal(result?.success, true, result?.output)
  const card = await prisma.agentCard.findFirstOrThrow({
    where: { runId: run.id }, select: { expiresAt: true, id: true, respondentUserIds: true, spec: true },
  })
  assert.deepEqual(result?.pendingInput, { cardId: card.id })
  assert.deepEqual(AgentCardSpecSchema.parse(card.spec), AgentCardSpecSchema.parse({
    schemaVersion: 1,
    title: 'Password for shop.example',
    blocks: [{
      type: 'secret', key: 'password', label: 'Shop password',
      destination: { kind: 'browser_field', agentBrowserId: s.personal.id, origin: ORIGIN },
    }],
    actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
  }))
  assert.deepEqual(card.respondentUserIds, [s.owner.id], 'the requester alone')
  const ttl = card.expiresAt!.getTime() - Date.now()
  assert.ok(ttl > 14 * 60_000 && ttl <= 15 * 60_000, `fifteen minutes, got ${ttl} ms`)
  // The browser stays: a person who answers inside its lifetime finds the page.
  assert.equal((await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: session.id } })).status, 'active')
})

runDatabaseTest('the fill checks before it types, counts what fails, and burns the entry on the third', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const { run, session } = await s.runWithBrowser({ kind: 'personal', threadId: s.homeThreadId })
  t.after(() => releaseCdp(session.id))
  const context = contextFor(prisma, s, { channelId: s.home.id, runId: run.id, threadId: s.homeThreadId })
  const fill = (fillId: string) => cloudBrowserTool(BROWSER_SECRET_FILL_TOOL_ID, { fillId, nodeId: 7 }, context)
  const canary = `Canary-${randomUUID()}`
  const onPage = async (page: Page) => {
    releaseCdp(session.id)
    const scripted = fakePage(page)
    await drive(prisma, session.id, scripted.cdp)
    return scripted
  }

  // Another agent's entry answers as none, and is not counted against it.
  const foreign = await pressed(prisma, s, {
    agentBrowserId: s.personal.id, agentId: (await prisma.agent.create({
      data: { name: 'Other', organizationId: s.organization.id },
    })).id, runId: run.id, threadId: s.homeThreadId, value: canary,
  })
  await onPage(passwordPage())
  assert.match((await fill(foreign.id))?.output ?? '', /No secure entry with that fill id/u)
  assert.equal((await prisma.browserSecretFill.findUniqueOrThrow({ where: { id: foreign.id } })).attempts, 0)

  const entry = await pressed(prisma, s, {
    agentBrowserId: s.teamStore.id, runId: run.id, threadId: s.homeThreadId, value: canary,
  })
  const typed: string[] = []
  // Asked in another browser (the team session), filled in the personal one.
  typed.push(...(await onPage(passwordPage())).inserted)
  assert.match((await fill(entry.id))?.output ?? '', /asked for in another browser/u)
  await prisma.browserSecretFill.update({ where: { id: entry.id }, data: { agentBrowserId: s.personal.id } })
  // The tab is on another site.
  const elsewhere = await onPage(passwordPage({ url: 'https://evil.example/login' }))
  const wrongSite = await fill(entry.id)
  assert.match(wrongSite?.output ?? '', /This tab is on evil\.example, not shop\.example\..*Nothing was entered\./u)
  typed.push(...elsewhere.inserted)
  // Not a password field: the third failure burns it.
  const textField = await onPage(passwordPage({ field: { localName: 'input', type: 'text' } }))
  const burned = await fill(entry.id)
  assert.match(burned?.output ?? '', /Only a password field.*third failed attempt, so the entry is gone/u)
  typed.push(...textField.inserted)
  assert.deepEqual(typed, [], 'nothing was typed by any failed check')
  assert.equal(await prisma.browserSecretFill.count({ where: { id: entry.id } }), 0)

  // An expired entry is gone on sight.
  const lapsed = await pressed(prisma, s, {
    agentBrowserId: s.personal.id, expiresAt: new Date(Date.now() - 1_000),
    runId: run.id, threadId: s.homeThreadId, value: canary,
  })
  await onPage(passwordPage())
  assert.match((await fill(lapsed.id))?.output ?? '', /expired/u)
  assert.equal(await prisma.browserSecretFill.count({ where: { id: lapsed.id } }), 0)
})

runDatabaseTest('the fill types the value once, and nothing the page then shows carries it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const { run, session } = await s.runWithBrowser({ kind: 'personal', threadId: s.homeThreadId })
  t.after(() => releaseCdp(session.id))
  const context = contextFor(prisma, s, { channelId: s.home.id, runId: run.id, threadId: s.homeThreadId })
  const canary = unflaggedCanary()
  const entry = await pressed(prisma, s, {
    agentBrowserId: s.personal.id, runId: run.id, threadId: s.homeThreadId, value: canary,
  })
  // The mirroring page: what is typed is copied into its text.
  const page = passwordPage({ axText: `You typed: ${canary}` })
  const scripted = fakePage(page)
  await drive(prisma, session.id, scripted.cdp)

  const filled = await cloudBrowserTool(BROWSER_SECRET_FILL_TOOL_ID, { fillId: entry.id, nodeId: 7 }, context)
  assert.equal(filled?.success, true, filled?.output)
  assert.equal(filled?.output, 'Entered into the password field on shop.example.')
  assert.deepEqual(scripted.inserted, [canary], 'the value went into the page, once')
  const used = await prisma.browserSecretFill.findUniqueOrThrow({ where: { id: entry.id } })
  assert.ok(used.consumedAt)
  assert.equal(used.consumedSessionId, session.id)
  assert.equal(used.consumedLoaderId, 'L-1')

  const again = await cloudBrowserTool(BROWSER_SECRET_FILL_TOOL_ID, { fillId: entry.id, nodeId: 7 }, context)
  assert.match(again?.output ?? '', /already used/u)
  assert.deepEqual(scripted.inserted, [canary])

  const observed = await cloudBrowserTool(BROWSER_OBSERVE_TOOL_ID, {}, context)
  assert.equal(observed?.success, true)
  assert.equal(observed?.output.includes(canary), false, observed?.output)
  assert.match(observed?.output ?? '', /You typed: \[secure entry\]/u)

  // The document the value went into downloads nothing until the tab moves on.
  const refused = await cloudBrowserTool(BROWSER_DOWNLOAD_TOOL_ID, { nodeId: 7 }, context)
  assert.match(refused?.output ?? '', /A password was entered into this page/u)
  page.loaderId = 'L-2'
  const moved = await cloudBrowserTool(BROWSER_DOWNLOAD_TOOL_ID, { nodeId: 7 }, context)
  assert.match(moved?.output ?? '', /no link to download/u, 'past the refusal, to the ordinary download checks')
})
