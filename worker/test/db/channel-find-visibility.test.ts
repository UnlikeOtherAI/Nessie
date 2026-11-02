import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { createPgPool } from '@nessie/runtime'

import { runChannelFindTool, runChannelListTool } from '../../src/run/pa-tools/channels.js'
import {
  describeBoundChannelIds, resolveBoundChannelReferences,
} from '../../src/run/pa-tools/bound-channel-references.js'
import { runAgentListTool } from '../../src/run/pa-tools/agent-placement.js'
import { runAgentReadTool } from '../../src/run/pa-tools/agent-config.js'
import { runTeamSearchTool } from '../../src/run/pa-tools/conversation-search.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

// `channel_find` narrows by a label/slug `OR`. The visibility predicate is an
// `OR` too, so spreading one object and then writing the other key replaced the
// visibility rule outright and the tool named private channels the person had
// never joined. These cases run against Postgres because the defect is the
// shape of the where clause, which a findMany stub cannot evaluate.

type Seed = {
  agentId: string
  memberChannelId: string
  organizationId: string
  outsiderChannelId: string
  projectId: string
  publicChannelId: string
  teamId: string
  userIds: string[]
  viewerId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const short = suffix.slice(0, 8)
  const [viewer, other] = await Promise.all([
    prisma.user.create({ data: { displayName: 'Viewer', email: `find-viewer-${suffix}@example.test` } }),
    prisma.user.create({ data: { displayName: 'Other', email: `find-other-${suffix}@example.test` } }),
  ])
  const organization = await prisma.organization.create({ data: { name: `channel-find-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, role: 'member', userId: viewer.id },
      { organizationId: organization.id, role: 'member', userId: other.id },
    ],
  })
  const project = await prisma.project.create({
    data: { name: `find-project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: `find-team-${suffix}`, projectId: project.id } })
  const channel = (label: string, visibility: 'public' | 'private') =>
    prisma.channel.create({
      data: {
        label: `${label}-${short}`,
        organizationId: organization.id,
        projectId: project.id,
        slug: `${label}-${short}`,
        teamId: team.id,
        type: 'standard',
        visibility,
      },
    })
  const publicChannel = await channel('findme-public', 'public')
  const memberChannel = await channel('findme-member', 'private')
  const outsiderChannel = await channel('findme-secret', 'private')
  await prisma.channelMember.createMany({
    data: [
      { channelId: memberChannel.id, userId: viewer.id },
      { channelId: outsiderChannel.id, userId: other.id },
    ],
  })
  const agent = await prisma.agent.create({
    data: {
      agentKind: 'personal_assistant',
      delegationMode: 'act_as_requesting_user',
      name: `find-agent-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      surfacePolicy: 'dm_only',
      systemManaged: true,
      teamId: team.id,
    },
  })
  return {
    agentId: agent.id,
    memberChannelId: memberChannel.id,
    organizationId: organization.id,
    outsiderChannelId: outsiderChannel.id,
    projectId: project.id,
    teamId: team.id,
    publicChannelId: publicChannel.id,
    userIds: [viewer.id, other.id],
    viewerId: viewer.id,
  }
}

const contextFor = async (prisma: PrismaClient, s: Seed): Promise<BuiltinToolRuntimeContext> => ({
  actorContext: await admitLocalActor(prisma, {
    actionContext: { effectiveUserId: s.viewerId, requestId: randomUUID() },
    actor: { actorId: s.viewerId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId },
  }),
  agentId: s.agentId,
  agentKind: 'personal_assistant',
  channel: { id: s.publicChannelId, organizationId: s.organizationId, systemChannelType: null },
  ledgerIdentity: null,
  prisma,
  realtimeTransport: {} as BuiltinToolRuntimeContext['realtimeTransport'],
  run: { id: randomUUID(), messageId: randomUUID(), threadId: randomUUID() },
  toolCallId: randomUUID(),
})

runDatabaseTest('project General references use Channel.project rather than the team anchor', async (t) => {
  const prisma = new PrismaClient()
  const pool = createPgPool(process.env.DATABASE_URL!, { max: 2, min: 0 })
  const s = await seed(prisma)
  t.after(async () => {
    await prisma.project.updateMany({ where: { organizationId: s.organizationId }, data: { teamId: null } })
    await prisma.organization.deleteMany({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: s.userIds } } })
    await prisma.$disconnect()
    await pool.end()
  })
  const projectName = `Decisions ${randomUUID()}`
  const project = await prisma.project.create({
    data: { name: projectName, organizationId: s.organizationId, teamId: s.teamId },
  })
  const root = await prisma.project.create({
    data: { name: projectName, organizationId: s.organizationId, teamId: s.teamId, channelRoot: true },
  })
  const general = (projectId: string) => prisma.channel.create({ data: {
    label: 'general', slug: 'general', organizationId: s.organizationId,
    projectId, teamId: s.teamId, type: 'standard', visibility: 'public',
  } })
  const [projectGeneral, standaloneGeneral] = await Promise.all([general(project.id), general(root.id)])
  const foreignTeam = await prisma.team.create({ data: { name: 'Other selected team', projectId: s.projectId } })
  const foreignProject = await prisma.project.create({ data: {
    name: 'Foreign decisions', organizationId: s.organizationId, teamId: foreignTeam.id,
  } })
  // A matching structural pointer cannot admit another team's owning project.
  const foreignGeneral = await general(foreignProject.id)
  const context = await contextFor(prisma, s)
  context.memoryCaptureConfig = { pool }
  const bare = await runChannelFindTool(context, { query: 'general' })
  assert.match(bare.outputPreview, new RegExp(projectGeneral.id))
  assert.match(bare.outputPreview, new RegExp(standaloneGeneral.id))
  assert.doesNotMatch(bare.outputPreview, new RegExp(foreignGeneral.id))
  assert.ok(bare.outputPreview.includes(`#${projectName}/general`))
  assert.ok(bare.outputPreview.includes('#general (Standalone channels /'))
  const scoped = await runChannelFindTool(context, {
    query: `${projectName.toLowerCase().replace(/ /g, '-')}/general`,
  })
  assert.match(scoped.outputPreview, new RegExp(projectGeneral.id))
  assert.doesNotMatch(scoped.outputPreview, new RegExp(standaloneGeneral.id))
  assert.ok(scoped.outputPreview.includes(`projectId=${project.id}`))
  const references = await resolveBoundChannelReferences(context, [projectGeneral.id])
  assert.equal(
    describeBoundChannelIds([projectGeneral.id], references),
    `[#${projectName}/general](/channels/${projectGeneral.id})`,
  )
  assert.equal(describeBoundChannelIds([standaloneGeneral.id], references), 'not in any visible channel')
  const foreignReferences = await resolveBoundChannelReferences(context, [foreignGeneral.id])
  assert.equal(foreignReferences.size, 0)
  const agent = await prisma.agent.create({ data: {
    name: 'Decision scribe', organizationId: s.organizationId, projectId: project.id, teamId: s.teamId,
  } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: projectGeneral.id } })
  const expectedLink = `[#${projectName}/general](/channels/${projectGeneral.id})`
  const listed = await runAgentListTool(context, { query: 'Decision scribe' })
  assert.ok(listed.outputPreview.includes(expectedLink))
  assert.doesNotMatch(listed.outputPreview, new RegExp(standaloneGeneral.id))
  const read = await runAgentReadTool(context, { agentId: agent.id })
  assert.ok(read.outputPreview.includes(`channels: ${expectedLink}`))
  assert.doesNotMatch(read.outputPreview, new RegExp(standaloneGeneral.id))
  const search = await runTeamSearchTool(context, 'general')
  assert.ok(search.outputPreview.includes(`#${projectName}/general`))
  assert.match(search.outputPreview, new RegExp(projectGeneral.id))
  assert.ok(search.outputPreview.includes('#general (Standalone channels /'))
})

runDatabaseTest('channel_find never names a private channel the person has not joined', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: s.userIds } } })
    await prisma.$disconnect()
  })
  const context = await contextFor(prisma, s)

  const found = await runChannelFindTool(context, { query: 'findme' })
  assert.match(found.outputPreview, new RegExp(s.publicChannelId))
  assert.match(found.outputPreview, new RegExp(s.memberChannelId))
  assert.doesNotMatch(
    found.outputPreview,
    new RegExp(s.outsiderChannelId),
    'a private channel the person never joined was returned by label match',
  )
  assert.doesNotMatch(found.outputPreview, /findme-secret/)

  // The directory listing shares the predicate and must agree with the finder.
  const listed = await runChannelListTool(context, {})
  assert.doesNotMatch(listed.outputPreview, new RegExp(s.outsiderChannelId))
})

// A deleted channel is soft-deleted (`deletedAt` with `archivedAt`), so an
// archived-channel filter hides it only where one exists. `channel_list` with
// `includeArchived` has none, and the attachment, destination and conversation
// search readers ask the same visibility predicate without one either — the
// predicate itself has to leave deleted channels out.
runDatabaseTest('a soft-deleted channel is invisible to the channel tools, archived listing included', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: s.userIds } } })
    await prisma.$disconnect()
  })
  const context = await contextFor(prisma, s)
  const now = new Date()
  await prisma.channel.updateMany({
    where: { id: { in: [s.publicChannelId, s.memberChannelId] } },
    data: { archivedAt: now, deletedAt: now },
  })

  const listed = await runChannelListTool(context, { includeArchived: true })
  assert.doesNotMatch(listed.outputPreview, new RegExp(s.publicChannelId), 'a deleted public channel was listed')
  assert.doesNotMatch(listed.outputPreview, new RegExp(s.memberChannelId), 'a deleted member channel was listed')

  const found = await runChannelFindTool(context, { query: 'findme' })
  assert.doesNotMatch(found.outputPreview, new RegExp(s.publicChannelId))
  assert.doesNotMatch(found.outputPreview, new RegExp(s.memberChannelId))
})
