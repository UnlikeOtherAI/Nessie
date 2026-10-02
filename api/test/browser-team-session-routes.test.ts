import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { BROWSER_OPEN_TOOL_ID } from '@nessie/runtime'
import { DEFAULT_BROWSER_HOMEPAGE } from '@nessie/schemas'

import { registerBrowserCloudAgentSessionRoutes } from '../src/routes/browser-cloud-agent-session.js'

/**
 * The team session through the real routes and database: a team's agents
 * each read only their own tabs in the one team session, and a request from
 * another team — or for a thread of another team — answers exactly as a
 * missing agent does, never with the first team's store.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `team-session ${suffix}` } })
  const user = await prisma.user.create({
    data: { displayName: 'Member', email: `team-session-${suffix}@example.test` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'member', userId: user.id },
  })
  const teamWithRoom = async (label: string) => {
    const project = await prisma.project.create({ data: { name: `${label}-${suffix}`, organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: `${label}-${suffix}`, projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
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
    return { agent, teamId: team.id, threadId: thread.id }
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
  return {
    alpha,
    beta,
    clerk,
    organizationId: organization.id,
    outsider,
    scout,
    userId: user.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.delete({ where: { id: user.id } })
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
        actor: { actorId: s.userId, actorType: 'user' },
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

const tabsOf = (app: Awaited<ReturnType<typeof appFor>>, team: string, threadId: string, agentId: string) =>
  app.inject({
    method: 'GET',
    url: `/api/threads/${threadId}/agents/${agentId}/browser/tabs`,
    headers: { 'x-team': team },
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
