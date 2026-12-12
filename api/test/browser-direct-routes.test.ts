import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { BROWSER_OPEN_TOOL_ID } from '@nessie/runtime'
import { DEFAULT_BROWSER_HOMEPAGE } from '@nessie/schemas'

import { registerBrowserCloudAgentSessionRoutes } from '../src/routes/browser-cloud-agent-session.js'
import { registerBrowserCloudControlRoutes } from '../src/routes/browser-cloud-controls.js'
import { registerBrowserCloudDirectRoutes } from '../src/routes/browser-cloud-direct.js'
import { registerBrowserCloudViewerRoutes } from '../src/routes/browser-cloud-viewer.js'
import { findOrCreateDmChannel, findOrCreatePrivateConversationChannel } from '../src/services/channel-dms.js'

/**
 * A person's direct browser through the real routes and database: it answers
 * only its person, only in their conversation with themselves, only in that
 * conversation's team — anything else is a missing thread or session — and
 * the team session's controls are taken only with the "shared with the whole
 * team" confirmation. The person's tabs and an agent's never cross.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `direct-routes ${suffix}` } })
  const person = async (label: string) => {
    const user = await prisma.user.create({
      data: { displayName: label, email: `direct-${label}-${suffix}@example.test` },
    })
    await prisma.organizationMember.create({
      data: { organizationId: organization.id, role: 'member', userId: user.id },
    })
    return user.id
  }
  const owner = await person('owner')
  const colleague = await person('colleague')
  const teamOf = async (label: string) => {
    const project = await prisma.project.create({ data: { name: `${label}-${suffix}`, organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: `${label}-${suffix}`, projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.teamMember.createMany({ data: [owner, colleague].map((userId) => ({ teamId: team.id, userId })) })
    const thread = async (data: Record<string, unknown>, members: string[]) => {
      const channel = await prisma.channel.create({
        data: {
          label: `c-${randomUUID()}`,
          organizationId: organization.id,
          projectId: project.id,
          teamId: team.id,
          members: { create: members.map((userId) => ({ userId })) },
          ...data,
        },
      })
      return { channelId: channel.id, threadId: (await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })).id }
    }
    // Direct messages are made the product's one way, never keyed here.
    const dm = async (currentUserId: string, targetUserId: string) => {
      const channel = await findOrCreateDmChannel(prisma, {
        currentUserId, organizationId: organization.id, targetUserId, teamId: team.id,
      })
      assert.ok(channel, 'direct message')
      return { channelId: channel.id, threadId: channel.defaultThreadId }
    }
    return {
      ownerSelf: await dm(owner, owner),
      colleagueSelf: await dm(colleague, colleague),
      pair: await dm(owner, colleague),
      room: await thread({ slug: `${label}-${suffix.slice(0, 8)}`, visibility: 'public' }, [owner, colleague]),
      projectId: project.id,
      teamId: team.id,
    }
  }
  const alpha = await teamOf('alpha')
  const beta = await teamOf('beta')
  const scout = await prisma.agent.create({
    data: {
      name: `scout-${suffix}`,
      organizationId: organization.id,
      projectId: alpha.projectId,
      teamId: alpha.teamId,
      toolPolicy: { [BROWSER_OPEN_TOOL_ID]: true },
    },
  })
  await prisma.agentBinding.create({ data: { agentId: scout.id, channelId: alpha.room.channelId } })
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      apiKeyRef: `secret_browserbase_${suffix}`,
      createdByUserId: owner,
      organizationId: organization.id,
      projectId: 'company',
      scope: 'organization',
    },
  })
  const teamStore = await prisma.agentBrowser.create({
    data: {
      browserbaseContextId: `ctx-${suffix}`,
      connectionId: connection.id,
      kind: 'team',
      organizationId: organization.id,
      teamId: alpha.teamId,
    },
  })
  await prisma.agentBrowserTab.createMany({
    data: [
      { ownerAgentId: scout.id, url: 'https://scout.example/report' },
      { ownerUserId: owner, url: 'https://owner.example/inbox' },
    ].map((row) => ({
      ...row, agentBrowserId: teamStore.id, organizationId: organization.id, position: 0, title: row.url,
    })),
  })
  /** A live direct browser of the owner, as the resume route leaves one: the browser and its one owner. */
  const directSession = async (threadId: string, agentBrowserId: string | null, sessionKind: 'team' | 'personal' | 'private') => {
    const browser = await prisma.cloudBrowser.create({
      data: {
        organizationId: organization.id,
        connectionId: connection.id,
        agentBrowserId,
        sessionKind,
        status: 'active',
        interactionTransport: 'mediated',
        browserbaseSessionId: `bb-${randomUUID()}`,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })
    return prisma.cloudBrowserSession.create({
      data: {
        organizationId: organization.id,
        browserId: browser.id,
        threadId,
        agentId: null,
        runId: null,
        requestedByUserId: owner,
        sessionKind,
        status: 'active',
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })
  }
  return {
    alpha,
    beta,
    colleague,
    directSession,
    organizationId: organization.id,
    owner,
    scout: scout.id,
    teamStoreId: teamStore.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [owner, colleague] } } })
    },
  }
}

type Seed = Awaited<ReturnType<typeof seed>>

const appFor = async (prisma: PrismaClient, s: Seed) => {
  const app = Fastify()
  const deps = {
    prisma,
    encryptionKeyRing: undefined,
    // The person and the selected team ride headers so one test can be several sessions.
    requireActorContext: (request: { headers: Record<string, unknown> }) => ({
      actor: { actorId: String(request.headers['x-user'] ?? s.owner), actorType: 'user', roles: ['member'] },
      actionContext: {},
      tenant: { organizationId: s.organizationId, teamId: String(request.headers['x-team'] ?? s.alpha.teamId) },
    }),
    requireUserActor: () => true,
    authenticateRequest: async () => null,
  }
  const operations = { homepageFor: async () => DEFAULT_BROWSER_HOMEPAGE }
  const input = {
    deps,
    operations,
    secretResolver: { resolve: async () => null },
    sendCloudBrowserError: () => false,
  }
  registerBrowserCloudViewerRoutes(app, deps as never)
  registerBrowserCloudAgentSessionRoutes(app, input as never)
  registerBrowserCloudDirectRoutes(app, input as never)
  registerBrowserCloudControlRoutes(app, input as never)
  await app.ready()
  return app
}

type App = Awaited<ReturnType<typeof appFor>>

const call = (
  app: App,
  method: 'GET' | 'POST',
  url: string,
  options: { team?: string; user?: string; body?: Record<string, unknown> } = {},
) => app.inject({
  method,
  url,
  headers: {
    ...(options.team ? { 'x-team': options.team } : {}),
    ...(options.user ? { 'x-user': options.user } : {}),
  },
  ...(method === 'POST' ? { payload: options.body ?? {} } : {}),
})

const codeOf = (response: { json: () => unknown }): unknown => {
  const body = response.json() as { error?: { code?: unknown }; code?: unknown }
  return body.error?.code ?? body.code
}

runDatabaseTest('the direct browser answers its person only, in their own conversation, in its team', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const app = await appFor(prisma, s)
  try {
    const face = (threadId: string, options: { team?: string; user?: string } = {}, session = 'personal') =>
      call(app, 'GET', `/api/v1/executors/threads/${threadId}/browser/direct?session=${session}`, options)

    const own = await face(s.alpha.ownerSelf.threadId)
    assert.equal(own.statusCode, 200)
    assert.deepEqual(own.json().data, {
      canReset: false, hasBrowser: false, quarantined: false, startPage: DEFAULT_BROWSER_HOMEPAGE, tabs: [],
    })
    assert.equal((await face(s.alpha.ownerSelf.threadId, {}, 'private')).statusCode, 200)

    const missing = await face(randomUUID())
    assert.equal(missing.statusCode, 404)
    for (const [threadId, options] of [
      // Another team selected, for this team's conversation with oneself.
      [s.alpha.ownerSelf.threadId, { team: s.beta.teamId }],
      // Another person.
      [s.alpha.ownerSelf.threadId, { user: s.colleague }],
      // A conversation with another person, and a shared room.
      [s.alpha.pair.threadId, {}],
      [s.alpha.room.threadId, {}],
    ] as const) {
      const refused = await face(threadId, options)
      assert.equal(refused.statusCode, 404, `${threadId} ${JSON.stringify(options)}`)
      assert.deepEqual(refused.json(), missing.json())
    }
    for (const path of ['resume', 'reset']) {
      const refused = await call(app, 'POST', `/api/v1/executors/threads/${s.alpha.ownerSelf.threadId}/browser/direct/${path}`, {
        team: s.beta.teamId, body: { session: 'team' },
      })
      assert.equal(refused.statusCode, 404)
    }
    // In the other team the same person has that team's own, empty face.
    const elsewhere = await face(s.beta.ownerSelf.threadId, { team: s.beta.teamId }, 'team')
    assert.equal(elsewhere.statusCode, 200)
    assert.equal(elsewhere.json().data.hasBrowser, false)
  } finally {
    await app.close()
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('the person’s tabs and an agent’s never cross through the routes', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const app = await appFor(prisma, s)
  try {
    const person = await call(app, 'GET', `/api/v1/executors/threads/${s.alpha.ownerSelf.threadId}/browser/direct?session=team`)
    assert.equal(person.statusCode, 200)
    assert.deepEqual(person.json().data.tabs.map((row: { url: string }) => row.url), ['https://owner.example/inbox'])
    const agent = await call(app, 'GET', `/api/v1/executors/threads/${s.alpha.room.threadId}/agents/${s.scout}/browser/tabs`)
    assert.equal(agent.statusCode, 200)
    assert.deepEqual(agent.json().data.tabs.map((row: { url: string }) => row.url), ['https://scout.example/report'])
  } finally {
    await app.close()
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a live direct browser is its person’s alone; the team session’s controls need the confirmation', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const app = await appFor(prisma, s)
  try {
    const live = await s.directSession(s.alpha.ownerSelf.threadId, s.teamStoreId, 'team')
    const detail = (options: { team?: string; user?: string } = {}) =>
      call(app, 'GET', `/api/v1/executors/browser-sessions/${live.id}`, options)

    const own = await detail()
    assert.equal(own.statusCode, 200)
    const body = own.json().data
    assert.equal(body.agentId, null)
    assert.equal(body.agentName, null)
    assert.equal(body.sessionKind, 'team')
    assert.equal(body.canControl, true)
    // Another team selected, or another person: as missing as a session that never was.
    const missing = await call(app, 'GET', `/api/v1/executors/browser-sessions/${randomUUID()}`)
    for (const options of [{ team: s.beta.teamId }, { user: s.colleague }]) {
      const refused = await detail(options)
      assert.equal(refused.statusCode, 404)
      assert.deepEqual(refused.json(), missing.json())
    }

    // It is listed in the person's own conversation, never in a room.
    const listed = (threadId: string) => call(app, 'GET', `/api/v1/executors/threads/${threadId}/browser-sessions?active=1`)
    assert.deepEqual(
      (await listed(s.alpha.ownerSelf.threadId)).json().data.sessions.map((row: { id: string }) => row.id),
      [live.id],
    )
    assert.deepEqual((await listed(s.alpha.room.threadId)).json().data.sessions, [])

    // A second direct browser while this one is live is refused.
    const second = await call(app, 'POST', `/api/v1/executors/threads/${s.alpha.ownerSelf.threadId}/browser/direct/resume`, {
      body: { session: 'private' },
    })
    assert.equal(second.statusCode, 409)
    assert.equal(codeOf(second), 'CLOUD_BROWSER_SESSION_ALREADY_OPEN')

    // The colleague never takes its controls.
    const stranger = await call(app, 'POST', `/api/v1/executors/browser-sessions/${live.id}/control`, { user: s.colleague })
    assert.equal(stranger.statusCode, 404)
    // The person, without the confirmation: refused, nothing saved.
    const unconfirmed = await call(app, 'POST', `/api/v1/executors/browser-sessions/${live.id}/control`)
    assert.equal(unconfirmed.statusCode, 409)
    assert.equal(codeOf(unconfirmed), 'CLOUD_BROWSER_TEAM_SHARE_UNCONFIRMED')
    assert.equal(await prisma.agentBrowserLogin.count({ where: { agentBrowserId: s.teamStoreId } }), 0)
    const untouched = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: live.id } })
    assert.equal(untouched.controlledByUserId, null)
    // With it: control, and a sign-in saved as confirmed for the team.
    const confirmed = await call(app, 'POST', `/api/v1/executors/browser-sessions/${live.id}/control`, {
      body: { sharedWithTeamConfirmed: true },
    })
    assert.equal(confirmed.statusCode, 200)
    const login = await prisma.agentBrowserLogin.findFirstOrThrow({ where: { agentBrowserId: s.teamStoreId } })
    assert.equal(login.userId, s.owner)
    assert.ok(login.teamShareConfirmedAt)

    // Who can remove it: the signer may reset the team session; a colleague
    // who neither signed it in nor administers the organisation may not.
    const signer = await call(app, 'GET', `/api/v1/executors/threads/${s.alpha.ownerSelf.threadId}/browser/direct?session=team`)
    assert.equal(signer.json().data.canReset, true)
    const colleagueFace = await call(app, 'GET', `/api/v1/executors/threads/${s.alpha.colleagueSelf.threadId}/browser/direct?session=team`, {
      user: s.colleague,
    })
    assert.equal(colleagueFace.json().data.canReset, false)
    const colleagueReset = await call(app, 'POST', `/api/v1/executors/threads/${s.alpha.colleagueSelf.threadId}/browser/direct/reset`, {
      user: s.colleague, body: { session: 'team' },
    })
    assert.equal(colleagueReset.statusCode, 403)
  } finally {
    await app.close()
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a group conversation shrunk to one member is not the person’s own', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const app = await appFor(prisma, s)
  const third = await prisma.user.create({
    data: { displayName: 'third', email: `direct-third-${randomUUID()}@example.test` },
  })
  try {
    await prisma.organizationMember.create({
      data: { organizationId: s.organizationId, role: 'member', userId: third.id },
    })
    await prisma.teamMember.create({ data: { teamId: s.alpha.teamId, userId: third.id } })
    // Made the product's one way, then left by everybody but the owner.
    const group = await findOrCreatePrivateConversationChannel(prisma, {
      agentIds: [],
      currentUserId: s.owner,
      organizationId: s.organizationId,
      teamId: s.alpha.teamId,
      userIds: [s.colleague, third.id],
    })
    assert.ok(group, 'group conversation')
    await prisma.channelMember.deleteMany({ where: { channelId: group.id, userId: { not: s.owner } } })

    const face = await call(app, 'GET', `/api/v1/executors/threads/${group.defaultThreadId}/browser/direct?session=personal`)
    assert.equal(face.statusCode, 404)
    // A live direct browser placed in it is nobody's either.
    const live = await s.directSession(group.defaultThreadId, null, 'private')
    assert.equal((await call(app, 'GET', `/api/v1/executors/browser-sessions/${live.id}`)).statusCode, 404)
    // The owner's real conversation with themselves still answers.
    assert.equal((await call(app, 'GET', `/api/v1/executors/threads/${s.alpha.ownerSelf.threadId}/browser/direct`)).statusCode, 200)
  } finally {
    await app.close()
    await s.cleanup()
    await prisma.user.delete({ where: { id: third.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})

runDatabaseTest('an agent and a person share the team browser through the routes, each in their own use', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const app = await appFor(prisma, s)
  try {
    // The person's direct browser on the team session, and the team agent's
    // run riding the same live browser beside it.
    const person = await s.directSession(s.alpha.ownerSelf.threadId, s.teamStoreId, 'team')
    const run = await prisma.run.create({ data: { agentId: s.scout, threadId: s.alpha.room.threadId } })
    const agent = await prisma.cloudBrowserSession.create({
      data: {
        organizationId: s.organizationId, browserId: person.browserId, threadId: s.alpha.room.threadId,
        agentId: s.scout, runId: run.id, requestedByUserId: s.owner, sessionKind: 'team', status: 'active',
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })

    // The person's conversation lists their own use only, never the agent's.
    const listed = await call(app, 'GET', `/api/v1/executors/threads/${s.alpha.ownerSelf.threadId}/browser-sessions?active=1`)
    assert.deepEqual(listed.json().data.sessions.map((row: { id: string }) => row.id), [person.id])

    // Their sign-in, confirmed for the team, marks the shared browser: the
    // agent's use reads it at once, and the agent's controls are untouched.
    const confirmed = await call(app, 'POST', `/api/v1/executors/browser-sessions/${person.id}/control`, {
      body: { sharedWithTeamConfirmed: true },
    })
    assert.equal(confirmed.statusCode, 200)
    assert.equal((await prisma.cloudBrowser.findUniqueOrThrow({ where: { id: person.browserId } })).authenticated, true)
    const agentUse = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: agent.id } })
    assert.equal(agentUse.controlledByUserId, null)

    // Done in the person's browser ends their use; the browser runs on for the agent.
    const done = await app.inject({ method: 'DELETE', url: `/api/v1/executors/browser-sessions/${person.id}` })
    assert.equal(done.statusCode, 204, done.body)
    assert.equal((await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: person.id } })).status, 'released')
    assert.equal((await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: agent.id } })).status, 'active')
    assert.equal((await prisma.cloudBrowser.findUniqueOrThrow({ where: { id: person.browserId } })).status, 'active')
  } finally {
    await app.close()
    await s.cleanup()
    await prisma.$disconnect()
  }
})
