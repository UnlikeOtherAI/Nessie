import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import type { BrowserbaseClient } from '../src/browserbase-client.js'
import type { CdpClient } from '../src/cdp-client.js'
import { ensureAgentBrowser } from '../src/agent-browser.js'
import { loadAgentBrowserLoginStatus } from '../src/agent-browser-access.js'
import { listAgentBrowserTabs, persistAgentBrowserTabs, type CapturedTab } from '../src/agent-browser-tabs.js'
import { resumeAgentBrowser } from '../src/resume.js'
import { selfConversationTeam } from '../src/self-conversation.js'
import { chooseBrowserSession } from '../src/session-choice.js'
import { claimSessionControl, userMayClaimCloudBrowserSessionControl } from '../src/session-control.js'
import { releaseCloudBrowserSession, type CloudBrowserDeps } from '../src/session-lifecycle.js'

/**
 * A person's direct use of the browser from their conversation with
 * themselves (plan step 3), decided from the database: a sign-in saved there
 * reaches exactly the agents the session's table says, a team sign-in needs
 * its confirmation, the person's tabs and an agent's never cross, and only
 * that person, in that conversation, in its team, drives it.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `direct ${suffix}` } })
  const person = async (label: string) => {
    const user = await prisma.user.create({
      data: { displayName: label, email: `${label}-${suffix}@example.test` },
    })
    await prisma.organizationMember.create({
      data: { organizationId: organization.id, role: 'member', userId: user.id },
    })
    return user.id
  }
  const owner = await person('owner')
  const colleague = await person('colleague')
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({ data: [owner, colleague].map((userId) => ({ teamId: team.id, userId })) })
  const otherProject = await prisma.project.create({ data: { name: `q-${suffix}`, organizationId: organization.id } })
  const otherTeam = await prisma.team.create({ data: { name: `u-${suffix}`, projectId: otherProject.id } })
  await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
  await prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: owner } })

  const agent = (data: Record<string, unknown>) => prisma.agent.create({
    data: { name: `a-${randomUUID()}`, organizationId: organization.id, projectId: project.id, teamId: team.id, ...data },
  })
  const teamAgent = await agent({})
  const assistant = await agent({
    agentKind: 'personal_assistant',
    systemManaged: true,
    surfacePolicy: 'dm_only',
    delegationMode: 'act_as_requesting_user',
  })

  const room = async (
    data: Record<string, unknown>,
    members: string[],
    agentId: string | null,
    teamProject: { projectId: string; teamId: string } = { projectId: project.id, teamId: team.id },
  ) => {
    const channel = await prisma.channel.create({
      data: {
        label: `c-${randomUUID()}`,
        organizationId: organization.id,
        ...teamProject,
        members: { create: members.map((userId) => ({ userId })) },
        ...data,
      },
    })
    if (agentId) await prisma.agentBinding.create({ data: { agentId, channelId: channel.id } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
    return { channelId: channel.id, threadId: thread.id }
  }
  // A conversation with oneself is recognised by its participants, never by
  // its key (made by `findOrCreateDmChannel` in the product), so these carry
  // none.
  const dm = { type: 'dm', visibility: 'private' }
  const ownerSelf = await room(dm, [owner], null)
  const colleagueSelf = await room(dm, [colleague], null)
  const ownerSelfElsewhere = await room(dm, [owner], null, { projectId: otherProject.id, teamId: otherTeam.id })
  // Under a root with no owning team, as direct messages are today: the
  // selected team stands in (`browserTeamForChannel`).
  const rootProject = await prisma.project.create({ data: { name: `root-${suffix}`, organizationId: organization.id } })
  const ownerSelfAtRoot = await room(dm, [owner], null, { projectId: rootProject.id, teamId: team.id })
  // Person to person: a direct message, but not one with themselves.
  const ownerAndColleague = await room(dm, [owner, colleague], null)
  // A group conversation everybody but the owner has left. Its group marker is
  // the one thing participants cannot show (the key here mirrors `groupDmKey`).
  const ownerShrunkGroup = await room(
    { ...dm, dmKey: `${organization.id}:${team.id}:group:${owner}:${colleague}:agents` },
    [owner],
    null,
  )
  const assistantHome = await room(
    { ...dm, systemChannelType: 'personal_assistant', dmKey: `pa:${organization.id}:${owner}` },
    [owner],
    assistant.id,
  )
  const colleagueAssistantHome = await room(
    { ...dm, systemChannelType: 'personal_assistant', dmKey: `pa:${organization.id}:${colleague}` },
    [colleague],
    assistant.id,
  )
  const sharedRoom = await room({ slug: `r-${suffix.slice(0, 8)}`, visibility: 'public' }, [owner, colleague], teamAgent.id)
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      apiKeyRef: `secret_browserbase_${suffix}`,
      createdByUserId: owner,
      organizationId: organization.id,
      projectId: 'company',
      scope: 'organization',
    },
  })

  return {
    assistant: assistant.id,
    assistantHome,
    colleague,
    colleagueAssistantHome,
    colleagueSelf,
    connectionId: connection.id,
    organizationId: organization.id,
    otherTeamId: otherTeam.id,
    owner,
    ownerAndColleague,
    ownerShrunkGroup,
    ownerSelf,
    ownerSelfAtRoot,
    ownerSelfElsewhere,
    sharedRoom,
    teamAgent: teamAgent.id,
    teamId: team.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [owner, colleague] } } })
    },
  }
}

type Seed = Awaited<ReturnType<typeof seed>>

const fakeClient = (): BrowserbaseClient => ({
  createSession: async () => ({
    id: `bb-${randomUUID()}`, connectUrl: 'wss://connect.browserbase.com/x', status: 'RUNNING',
  }),
  endSession: async () => undefined,
  liveView: async () => ({ debuggerFullscreenUrl: 'https://x.browserbase.com/v', pages: [] }),
  createContext: async () => ({ id: `ctx-${randomUUID()}` }),
  deleteContext: async () => undefined,
})

/**
 * A browser with these pages open (`t0`, `t1`, …), or the one blank page a new
 * browser starts on; a tab it is asked to create joins them. Records what it
 * was asked to do.
 */
const fakeCdp = (pages: Array<{ url: string; title: string }>, calls: string[] = []): CdpClient => {
  const open = (pages.length > 0 ? pages : [{ url: 'about:blank', title: '' }])
    .map((page, index) => ({ ...page, targetId: `t${index}`, type: 'page' }))
  let next = open.length
  return {
    call: async (method, params) => {
      calls.push(`${method}:${String(params?.url ?? '')}`)
      if (method === 'Target.attachToTarget') return { sessionId: `s-${String(params?.targetId)}` }
      if (method === 'Target.createTarget') {
        const targetId = `t${next++}`
        open.push({ url: String(params?.url ?? 'about:blank'), title: '', targetId, type: 'page' })
        return { targetId }
      }
      if (method === 'Page.captureScreenshot') return { data: Buffer.from('jpeg').toString('base64') }
      return {}
    },
    pageSessionId: () => 'page',
    attachToPage: async () => 'page',
    targets: async () => open.map((page) => ({ ...page })),
    close: () => undefined,
    closed: new Promise(() => undefined),
  }
}

const deps = (prisma: PrismaClient, cdp: CdpClient = fakeCdp([])): CloudBrowserDeps => ({
  prisma,
  resolveSecret: async () => 'bb-key',
  clientFactory: () => fakeClient(),
  connect: async () => cdp,
  encryptionSecret: 'test-auth-secret',
})

/** The person opens their own browser from their conversation with themselves. */
const openDirect = (
  prisma: PrismaClient,
  s: Seed,
  session: 'personal' | 'team' | 'private',
  cdp?: CdpClient,
) => resumeAgentBrowser(deps(prisma, cdp), {
  organizationId: s.organizationId,
  agentId: null,
  privateSession: session === 'private',
  principalUserId: session === 'personal' ? s.owner : null,
  threadId: s.ownerSelf.threadId,
  teamId: s.teamId,
  userId: s.owner,
})

/** The store an agent's run would open, as `browser_open` decides it. */
const storeFor = async (
  prisma: PrismaClient,
  s: Seed,
  agentId: string,
  where: { channelId: string; threadId: string },
  personUserId: string,
) => {
  const choice = await chooseBrowserSession(prisma, {
    organizationId: s.organizationId,
    agentId,
    ...where,
    personUserId,
    selectedTeamId: s.teamId,
  })
  assert.ok('kind' in choice && choice.kind !== 'private', `expected a saved session, got ${JSON.stringify(choice)}`)
  return ensureAgentBrowser(deps(prisma), {
    organizationId: s.organizationId,
    teamId: choice.teamId,
    principalUserId: choice.kind === 'personal' ? choice.userId : null,
  })
}

const release = (prisma: PrismaClient, sessionId: string, cdp: CdpClient = fakeCdp([])) =>
  releaseCloudBrowserSession(deps(prisma, cdp), { sessionId, releasedBy: 'viewer_done' })

const tab = (position: number, url: string): CapturedTab => ({
  position, url, title: url, screenshot: null, screenshotMime: null,
})

runDatabaseTest('a sign-in saved on the personal session here reaches that person’s assistant only', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const opened = await openDirect(prisma, s, 'personal')
    const owner = await prisma.cloudBrowserSession.findUniqueOrThrow({
      where: { id: opened.sessionId },
      select: {
        agentId: true, runId: true, sessionKind: true, requestedByUserId: true,
        browser: { select: { agentBrowserId: true } },
      },
    })
    const row = { ...owner, agentBrowserId: owner.browser.agentBrowserId }
    assert.equal(row.agentId, null)
    assert.equal(row.runId, null)
    assert.equal(row.sessionKind, 'personal')
    assert.equal(row.requestedByUserId, s.owner)

    // Nobody else takes its controls; the person does, and that saves the
    // sign-in into their personal session with no team question asked.
    assert.equal(await claimSessionControl(prisma, { sessionId: opened.sessionId, userId: s.colleague }), false)
    assert.equal(await claimSessionControl(prisma, { sessionId: opened.sessionId, userId: s.owner }), true)
    const logins = await prisma.agentBrowserLogin.findMany({ where: { agentBrowserId: row.agentBrowserId! } })
    assert.deepEqual(logins.map((login) => login.userId), [s.owner])
    assert.equal(await release(prisma, opened.sessionId), true)

    // The person's assistant, in their private conversation, opens that store.
    const own = await storeFor(prisma, s, s.assistant, s.assistantHome, s.owner)
    assert.equal(own.id, row.agentBrowserId)
    assert.equal(own.loginCount, 1)
    // The colleague's assistant, in the colleague's own private conversation,
    // and a team agent in a shared room each open another store, signed in to
    // nothing.
    const theirs = await storeFor(prisma, s, s.assistant, s.colleagueAssistantHome, s.colleague)
    const team = await storeFor(prisma, s, s.teamAgent, s.sharedRoom, s.owner)
    for (const other of [theirs, team]) {
      assert.notEqual(other.id, row.agentBrowserId)
      assert.equal(other.loginCount, 0)
    }
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a team sign-in here is refused without the confirmation; with it, the team’s agents use it', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const opened = await openDirect(prisma, s, 'team')
    const owner = await prisma.cloudBrowserSession.findUniqueOrThrow({
      where: { id: opened.sessionId }, include: { browser: true },
    })
    const row = { ...owner, agentBrowserId: owner.browser.agentBrowserId }
    assert.equal(row.sessionKind, 'team')

    await assert.rejects(
      claimSessionControl(prisma, { sessionId: opened.sessionId, userId: s.owner }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_TEAM_SHARE_UNCONFIRMED',
    )
    // Refused whole: no control taken, no sign-in saved.
    const refused = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: opened.sessionId } })
    assert.equal(refused.controlledByUserId, null)
    assert.equal(await prisma.agentBrowserLogin.count({ where: { agentBrowserId: row.agentBrowserId! } }), 0)

    assert.equal(await claimSessionControl(prisma, {
      sessionId: opened.sessionId, sharedWithTeamConfirmed: true, userId: s.owner,
    }), true)
    const login = await prisma.agentBrowserLogin.findFirstOrThrow({ where: { agentBrowserId: row.agentBrowserId! } })
    assert.equal(login.userId, s.owner)
    assert.ok(login.teamShareConfirmedAt)
    assert.equal(await release(prisma, opened.sessionId), true)

    // Another agent of the team, in a shared room, opens the same store,
    // signed in and usable.
    const team = await storeFor(prisma, s, s.teamAgent, s.sharedRoom, s.colleague)
    assert.equal(team.id, row.agentBrowserId)
    assert.equal(team.loginCount, 1)
    assert.equal((await loadAgentBrowserLoginStatus(prisma, team.id))?.permitsSensitiveUse, true)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('the person’s tabs and an agent’s never cross', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const store = await ensureAgentBrowser(deps(prisma), {
      organizationId: s.organizationId, teamId: s.teamId, principalUserId: null,
    })
    await persistAgentBrowserTabs(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: store.id,
      owner: { agentId: s.teamAgent },
      tabs: [tab(0, 'https://agent.example/report')],
    })

    // The person's own first browser on the team session restores none of the
    // agent's tabs: it opens on the start page.
    const navigations: string[] = []
    const opened = await openDirect(prisma, s, 'team', fakeCdp([], navigations))
    assert.equal(opened.restoredTabs, 0)
    assert.equal(navigations.some((call) => call.includes('agent.example')), false)

    // Its stop saves what it had open as the person's tabs.
    assert.equal(
      await release(prisma, opened.sessionId, fakeCdp([{ url: 'https://person.example/inbox', title: 'Inbox' }])),
      true,
    )
    const list = (owner: { agentId: string } | { userId: string }) => listAgentBrowserTabs(prisma, {
      organizationId: s.organizationId, agentBrowserId: store.id, owner,
    })
    assert.deepEqual((await list({ userId: s.owner })).map((row) => row.url), ['https://person.example/inbox'])
    assert.deepEqual((await list({ agentId: s.teamAgent })).map((row) => row.url), ['https://agent.example/report'])
    assert.deepEqual(await list({ userId: s.colleague }), [])
    const rows = await prisma.agentBrowserTab.findMany({
      where: { agentBrowserId: store.id },
      select: { ownerAgentId: true, ownerUserId: true, url: true },
      orderBy: { url: 'asc' },
    })
    assert.deepEqual(rows, [
      { ownerAgentId: s.teamAgent, ownerUserId: null, url: 'https://agent.example/report' },
      { ownerAgentId: null, ownerUserId: s.owner, url: 'https://person.example/inbox' },
    ])

    // The agent's resume reopens its own tab only; the person's reopens theirs.
    const agentCalls: string[] = []
    const agentResume = await resumeAgentBrowser(deps(prisma, fakeCdp([], agentCalls)), {
      organizationId: s.organizationId, agentId: s.teamAgent, principalUserId: null,
      threadId: s.sharedRoom.threadId, teamId: s.teamId, userId: s.colleague,
    })
    assert.deepEqual(agentCalls.filter((call) => call.startsWith('Page.navigate')), ['Page.navigate:https://agent.example/report'])
    await release(prisma, agentResume.sessionId)
    const personCalls: string[] = []
    const personResume = await openDirect(prisma, s, 'team', fakeCdp([], personCalls))
    assert.deepEqual(personCalls.filter((call) => call.startsWith('Page.navigate')), ['Page.navigate:https://person.example/inbox'])
    await release(prisma, personResume.sessionId)

    // A private window keeps nothing, however it is stopped.
    const throwaway = await openDirect(prisma, s, 'private')
    const privateRow = await prisma.cloudBrowserSession.findUniqueOrThrow({
      where: { id: throwaway.sessionId }, include: { browser: true },
    })
    assert.equal(privateRow.browser.agentBrowserId, null)
    assert.equal(privateRow.sessionKind, 'private')
    await release(prisma, throwaway.sessionId, fakeCdp([{ url: 'https://untrusted.example', title: 'x' }]))
    assert.equal(await prisma.agentBrowserTab.count({ where: { url: 'https://untrusted.example' } }), 0)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('only the person, in their conversation with themselves and its team, drives their browser', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const self = (threadId: string, userId: string, selectedTeamId = s.teamId) =>
      selfConversationTeam(prisma, { organizationId: s.organizationId, selectedTeamId, threadId, userId })
    assert.equal(await self(s.ownerSelf.threadId, s.owner), s.teamId)
    // The conversation's own team wins over the selected one…
    assert.equal(await self(s.ownerSelfElsewhere.threadId, s.owner), s.otherTeamId)
    // …and under a root with no owning team the selected team stands in.
    assert.equal(await self(s.ownerSelfAtRoot.threadId, s.owner), s.teamId)
    assert.equal(await self(s.ownerSelfAtRoot.threadId, s.owner, s.otherTeamId), s.otherTeamId)
    // Somebody else's, a conversation with another person, an agent's home
    // and a shared room are none of them a conversation with oneself.
    assert.equal(await self(s.ownerSelf.threadId, s.colleague), null)
    assert.equal(await self(s.colleagueSelf.threadId, s.owner), null)
    assert.equal(await self(s.ownerAndColleague.threadId, s.owner), null)
    assert.equal(await self(s.ownerShrunkGroup.threadId, s.owner), null)
    assert.equal(await self(s.assistantHome.threadId, s.owner), null)
    assert.equal(await self(s.sharedRoom.threadId, s.owner), null)

    const opened = await openDirect(prisma, s, 'personal')
    const may = (userId: string, teamId?: string) =>
      userMayClaimCloudBrowserSessionControl(prisma, { sessionId: opened.sessionId, teamId, userId })
    assert.equal(await may(s.owner), true)
    assert.equal(await may(s.owner, s.teamId), true)
    assert.equal(await may(s.colleague), false)
    // With another team selected, nobody drives it — not even its person.
    assert.equal(await may(s.owner, s.otherTeamId), false)
    // Moved to a thread that is not the person's own, or to their own in
    // another team, nobody drives it.
    for (const threadId of [s.sharedRoom.threadId, s.ownerSelfElsewhere.threadId, s.ownerShrunkGroup.threadId]) {
      await prisma.cloudBrowserSession.update({ where: { id: opened.sessionId }, data: { threadId } })
      assert.equal(await may(s.owner), false)
    }
    await release(prisma, opened.sessionId)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})
