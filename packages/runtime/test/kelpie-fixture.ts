import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, privateAgentHomeKey, type KelpieHello } from '@nessie/schemas'
import { claimKelpieConnection, type CreateKelpieJobInput } from '../src/kelpie.js'

export const kelpieFixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const owner = { issuer: 'https://uoa.example.test', subject: randomUUID() }
  const externalOrgId = `kelpie-org-${randomUUID()}`
  const externalTeamId = `kelpie-team-${randomUUID()}`
  const user = await prisma.user.create({ data: { uoaSub: owner.subject } })
  const org = await prisma.organization.create({ data: { name: null, externalOrgId } })
  t.after(async () => {
    await prisma.kelpieDevice.deleteMany({ where: { ownerIssuer: owner.issuer, ownerSubject: owner.subject } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationPrincipal.create({
    data: { organizationId: org.id, userId: user.id, uoaSub: owner.subject },
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: null, channelRoot: true } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: null, externalOrgId, externalTeamId } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const homeTeam = await prisma.team.create({ data: { projectId: project.id,
    name: null, systemManaged: true } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, teamId: team.id,
    ownerUserId: user.id, name: 'Kelpie agent', visibility: 'private' } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, teamId: homeTeam.id,
    projectId: project.id, slug: randomUUID(), label: 'Private', type: 'dm', visibility: 'private',
    dmKey: privateAgentHomeKey({ organizationId: org.id, agentId: agent.id, ownerUserId: user.id }) } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
  await prisma.agentBinding.create({ data: { channelId: channel.id, agentId: agent.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
    principalUserId: user.id, status: 'running' } })
  const hello: KelpieHello = { type: 'hello', protocol: 1, ticket: 'test-only', installationId: randomUUID(),
    label: 'Personal browser', platform: 'windows', capabilities: ['browser.control', 'page.extract'],
    lifecycle: 'ready', modelReady: true, modelInstalled: true, modelCapabilities: ['text'], delegatedBrowsing: false }
  const connection = await claimKelpieConnection(prisma, owner, hello)
  const actorContext = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: org.id, teamId: team.id, channelId: channel.id },
    actionContext: { requestId: randomUUID(), agentId: agent.id, threadId: thread.id,
      uoaIdentity: { subject: owner.subject, organizationId: externalOrgId,
        teamId: externalTeamId, tokenVersion: 1 } } })
  const input: CreateKelpieJobInput = { owner, requesterUserId: user.id, deviceId: connection.deviceId,
    organizationId: org.id, teamId: team.id, agentId: agent.id, threadId: thread.id, runId: run.id,
    toolCallId: randomUUID(), operation: 'snapshot', tabId: 'tab-1', tabVersion: 'document-1', input: {},
    deadline: new Date(Date.now() + 60_000), waitForResult: true,
    resumeState: { actorContext, interactive: true, messageId: randomUUID() } }
  return { prisma, owner, user, org, team, homeTeam, agent, thread, run, hello, connection, input,
    ring: { activeVersion: 'test', keys: { test: 'kelpie-focused-test-key' } } }
}
