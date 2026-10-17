import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { BROWSER_OPEN_TOOL_ID } from '@nessie/runtime'
import { DEFAULT_BROWSER_HOMEPAGE } from '@nessie/schemas'

import { registerBrowserCloudAgentSessionRoutes } from '../src/routes/browser-cloud-agent-session.js'

/**
 * Team and personal sessions through the real routes and database: a team's
 * agents each read only their own tabs in the one team session; the assistant
 * in a person's private conversation shows that person's personal session;
 * and a request from another team, another person, or for a thread of another
 * team answers exactly as a missing agent does, never with that store.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `team-session ${suffix}` } })
  const user = await prisma.user.create({
    data: { displayName: 'Member', email: `team-session-${suffix}@example.test` },
  })
  const colleague = await prisma.user.create({
    data: { displayName: 'Colleague', email: `team-session-colleague-${suffix}@example.test` },
  })
  await prisma.organizationPrincipal.createMany({
    data: [user.id, colleague.id].map((userId) => ({ organizationId: organization.id, userId })),
  })
  await prisma.organizationMember.createMany({
    data: [user.id, colleague.id].map((userId) => ({ organizationId: organization.id, role: 'member' as const, userId })),
  })
  const teamWithRoom = async (label: string) => {
    const project = await prisma.project.create({ data: { name: `${label}-${suffix}`, organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: `${label}-${suffix}`, projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.teamMember.createMany({ data: [user.id, colleague.id].map((userId) => ({ teamId: team.id, userId })) })
    const channel = await prisma.channel.create({
      data: {
        label: `${label}-${suffix}`,
        slug: `${label}-${suffix.slice(0, 8)}`,
        organizationId: organization.id,
        projectId: project.id,
        teamId: team.id,
        visibility: 'public',
        members: { create: { userId: user.id } },
      },
    })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
    const agent = async (name: string) => {
      const created = await prisma.agent.create({
        data: {
          name: `${name}-${suffix}`,
          organizationId: organization.id,
          projectId: project.id,
          teamId: team.id,
          toolPolicy: { [BROWSER_OPEN_TOOL_ID]: true },
        },
      })
      await prisma.agentBinding.create({ data: { agentId: created.id, channelId: channel.id } })
      return created.id
    }
    return { agent, projectId: project.id, teamId: team.id, threadId: thread.id }
  }
  const alpha = await teamWithRoom('alpha')
  const beta = await teamWithRoom('beta')
  const scout = await alpha.agent('scout')
  const clerk = await alpha.agent('clerk')
  const outsider = await beta.agent('outsider')
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      apiKeyRef: `secret_browserbase_${suffix}`,
      createdByUserId: user.id,
      organizationId: organization.id,
      projectId: 'company',
      scope: 'organization',
    },
  })
  // Alpha's one team session, with tabs each of its agents left there.
  const session = await prisma.agentBrowser.create({
    data: {
      browserbaseContextId: `ctx-${suffix}`,
      connectionId: connection.id,
      kind: 'team',
      organizationId: organization.id,
      teamId: alpha.teamId,
    },
  })
  const leaveTab = (ownerAgentId: string, url: string) => prisma.agentBrowserTab.create({
    data: { agentBrowserId: session.id, organizationId: organization.id, ownerAgentId, position: 0, title: url, url },
  })
  await leaveTab(scout, 'https://scout.example/report')
  await leaveTab(clerk, 'https://clerk.example/ledger')

  // The person's assistant and its private conversation with them in alpha.
  const assistant = await prisma.agent.create({
    data: {
      name: `pa-${suffix}`,
      organizationId: organization.id,
      projectId: alpha.projectId,
      teamId: alpha.teamId,
      agentKind: 'personal_assistant',
      systemManaged: true,
      surfacePolicy: 'dm_only',
      delegationMode: 'act_as_requesting_user',
    },
  })
  const home = await prisma.channel.create({
    data: {
      label: `pa-${suffix}`,
      organizationId: organization.id,
      projectId: alpha.projectId,
      teamId: alpha.teamId,
      type: 'dm',
      visibility: 'private',
      systemChannelType: 'personal_assistant',
      dmKey: `pa:${organization.id}:${user.id}:${alpha.teamId}`,
      members: { create: { userId: user.id } },
    },
  })
  await prisma.agentBinding.create({ data: { agentId: assistant.id, channelId: home.id } })
  const homeThread = await prisma.thread.create({ data: { channelId: home.id, title: 'general' } })
  const personal = await prisma.agentBrowser.create({
    data: {
      browserbaseContextId: `ctx-personal-${suffix}`,
      connectionId: connection.id,
      kind: 'personal',
      organizationId: organization.id,
      principalUserId: user.id,
      teamId: alpha.teamId,
    },
  })
  await prisma.agentBrowserTab.create({
    data: {
      agentBrowserId: personal.id, organizationId: organization.id, ownerAgentId: assistant.id,
      position: 0, title: 'Inbox', url: 'https://mail.example/inbox',
    },
  })
  return {
    alpha,
    beta,
    assistant: assistant.id,
    clerk,
    colleagueId: colleague.id,
    homeThreadId: homeThread.id,
    organizationId: organization.id,
    outsider,
    scout,
    userId: user.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [user.id, colleague.id] } } })
    },
  }
}

const appFor = async (prisma: PrismaClient, s: Awaited<ReturnType<typeof seed>>) => {
  const app = Fastify()
  registerBrowserCloudAgentSessionRoutes(app, {
    deps: {
      prisma,
      encryptionKeyRing: undefined,
      // The selected team rides a header so one test can be two sessions.
      requireActorContext: (request: { headers: Record<string, unknown> }) => ({
        actionContext: { requestId: randomUUID() },
        actor: { actorId: String(request.headers['x-user'] ?? s.userId), actorType: 'user' },
        tenant: { organizationId: s.organizationId, teamId: String(request.headers['x-team']) },
      }),
      requireUserActor: () => true,
    },
    operations: { homepageFor: async () => DEFAULT_BROWSER_HOMEPAGE },
    secretResolver: { resolve: async () => null },
    sendCloudBrowserError: () => false,
  } as never)
  await app.ready()
  return app
}

const tabsOf = (
  app: Awaited<ReturnType<typeof appFor>>,
  team: string,
  threadId: string,
  agentId: string,
  user?: string,
) =>
  app.inject({
    method: 'GET',
    url: `/api/threads/${threadId}/agents/${agentId}/browser/tabs`,
    headers: { 'x-team': team, ...(user ? { 'x-user': user } : {}) },
  })

runDatabaseTest('each agent of a team reads only its own tabs in the one team session', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const app = await appFor(prisma, s)
  try {
    const scout = await tabsOf(app, s.alpha.teamId, s.alpha.threadId, s.scout)
    assert.equal(scout.statusCode, 200)
    const scoutBody = scout.json().data
    assert.equal(scoutBody.hasBrowser, true)
    assert.equal(scoutBody.startPage, DEFAULT_BROWSER_HOMEPAGE)
    assert.deepEqual(scoutBody.tabs.map((row: { url: string }) => row.url), ['https://scout.example/report'])

    const clerk = (await tabsOf(app, s.alpha.teamId, s.alpha.threadId, s.clerk)).json().data
    assert.deepEqual(clerk.tabs.map((row: { url: string }) => row.url), ['https://clerk.example/ledger'])
  } finally {
    await app.close()
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('another team never reaches the team session: it answers as a missing agent', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const app = await appFor(prisma, s)
  try {
    const missing = await tabsOf(app, s.alpha.teamId, s.alpha.threadId, randomUUID())
    assert.equal(missing.statusCode, 404)

    // The same person with the other team selected asks for alpha's room.
    const crossTeam = await tabsOf(app, s.beta.teamId, s.alpha.threadId, s.scout)
    assert.equal(crossTeam.statusCode, missing.statusCode)
    assert.deepEqual(crossTeam.json(), missing.json())
    const resume = await app.inject({
      method: 'POST',
      url: `/api/threads/${s.alpha.threadId}/agents/${s.scout}/browser/resume`,
      headers: { 'x-team': s.beta.teamId },
    })
    assert.equal(resume.statusCode, 404)
    assert.equal(resume.json().error?.code ?? resume.json().code, missing.json().error?.code ?? missing.json().code)

    // Beta's own agent in beta's own room has no session yet; alpha's tabs
    // and its store never surface there.
    const beta = await tabsOf(app, s.beta.teamId, s.beta.threadId, s.outsider)
    assert.equal(beta.statusCode, 200)
    assert.deepEqual(beta.json().data, {
      hasBrowser: false, quarantined: false, startPage: DEFAULT_BROWSER_HOMEPAGE, tabs: [],
    })
  } finally {
    await app.close()
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('the assistant in a person’s private conversation shows that person’s personal session only to them', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const app = await appFor(prisma, s)
  try {
    const own = await tabsOf(app, s.alpha.teamId, s.homeThreadId, s.assistant)
    assert.equal(own.statusCode, 200)
    assert.deepEqual(own.json().data.tabs.map((row: { url: string }) => row.url), ['https://mail.example/inbox'])

    const missing = (await tabsOf(app, s.alpha.teamId, s.alpha.threadId, randomUUID())).json()
    // Another person in the same team never reaches it.
    const colleague = await tabsOf(app, s.alpha.teamId, s.homeThreadId, s.assistant, s.colleagueId)
    assert.equal(colleague.statusCode, 404)
    assert.deepEqual(colleague.json(), missing)
    // The same person with another team selected never reaches it either.
    const otherTeam = await tabsOf(app, s.beta.teamId, s.homeThreadId, s.assistant)
    assert.equal(otherTeam.statusCode, 404)
    assert.deepEqual(otherTeam.json(), missing)
  } finally {
    await app.close()
    await s.cleanup()
    await prisma.$disconnect()
  }
})
