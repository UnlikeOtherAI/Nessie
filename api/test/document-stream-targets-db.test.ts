import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, loadSpaceViewer } from '@nessie/knowledge'
import { resolveLiveEntitlements } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { getThreadDocumentStream, listThreadDocumentStreams, retargetDocumentStream } from '../src/services/document-streams.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('legacy streamed destinations hydrate only current readable targets in the selected team', async (t) => {
  const prisma = new PrismaClient()
  const user = await prisma.user.create({ data: { displayName: 'Target reader', email: `${randomUUID()}@example.test` } })
  const other = await prisma.user.create({ data: { displayName: 'Private owner', email: `${randomUUID()}@example.test` } })
  const org = await prisma.organization.create({ data: { name: `target-${randomUUID()}` } })
  t.after(async () => {
    try { await prisma.organization.delete({ where: { id: org.id } }) } finally {
      try { await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } }) } finally {
        await prisma.$disconnect()
      }
    }
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  const scopes = await Promise.all(['Selected', 'Sibling'].map(async (name) => {
    const project = await prisma.project.create({ data: { organizationId: org.id, name } })
    const team = await prisma.team.create({ data: { name, projectId: project.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    const space = await prisma.knowledgeSpace.create({ data: {
      createdBy: user.id, name: `${name} docs`, organizationId: org.id,
      projectId: project.id, teamId: team.id, visibility: 'project',
    } })
    const parent = await prisma.knowledgePage.create({ data: {
      createdBy: user.id, title: `${name} parent`, organizationId: org.id,
      projectId: project.id, teamId: team.id, spaceId: space.id,
    } })
    return { parent, project, space, team }
  }))
  const [selected, sibling] = scopes
  assert.ok(selected && sibling)
  const privateSpace = await prisma.knowledgeSpace.create({ data: {
    createdBy: other.id, name: 'Private guessed name', organizationId: org.id,
    projectId: selected.project.id, teamId: selected.team.id, visibility: 'private',
  } })
  const privateParent = await prisma.knowledgePage.create({ data: {
    createdBy: other.id, title: 'Private guessed parent', organizationId: org.id,
    projectId: selected.project.id, teamId: selected.team.id, spaceId: privateSpace.id,
  } })
  const channel = await prisma.channel.create({ data: {
    organizationId: org.id, projectId: selected.project.id, teamId: selected.team.id,
    slug: `target-${randomUUID()}`, label: 'Target room', type: 'standard', visibility: 'public',
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: {
    name: 'Writer', organizationId: org.id, projectId: selected.project.id, teamId: selected.team.id,
  } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
  const session = await prisma.runDocumentSession.create({ data: {
    agentId: agent.id, organizationId: org.id, runId: run.id, threadId: thread.id,
    invocationId: randomUUID(), toolCallId: randomUUID(), title: 'Model title',
  } })
  const input = { authority: { teamId: selected.team.id }, organizationId: org.id,
    sessionId: session.id, threadId: thread.id, uoaIdentity: undefined, userId: user.id }
  const empty = { parentPageId: null, parentTitle: null, spaceId: null, spaceName: null }
  for (const target of [
    { spaceId: sibling.space.id, parentPageId: sibling.parent.id },
    { spaceId: privateSpace.id, parentPageId: privateParent.id },
  ]) {
    await prisma.runDocumentSession.update({ where: { id: session.id }, data: target })
    assert.deepEqual((await getThreadDocumentStream(prisma, input))?.session.target, empty)
    assert.deepEqual((await listThreadDocumentStreams(prisma, input))[0]?.target, empty)
  }
  // Same reader is entitled to both teams; the selected team still comes first.
  await prisma.runDocumentSession.update({ where: { id: session.id }, data: {
    spaceId: sibling.space.id, parentPageId: sibling.parent.id,
    overrideSpaceId: selected.space.id, overrideParentPageId: selected.parent.id,
  } })
  const permitted = { parentPageId: selected.parent.id, parentTitle: selected.parent.title,
    spaceId: selected.space.id, spaceName: selected.space.name }
  assert.deepEqual((await getThreadDocumentStream(prisma, input))?.session.target, permitted)
  // A guessed parent cannot be paired with an authorized unrelated space.
  await prisma.runDocumentSession.update({
    where: { id: session.id }, data: { overrideParentPageId: privateParent.id },
  })
  assert.deepEqual((await getThreadDocumentStream(prisma, input))?.session.target,
    { ...permitted, parentPageId: null, parentTitle: null })
  const privateSibling = await prisma.knowledgePage.create({ data: {
    createdBy: other.id, title: 'Private-source folder', organizationId: org.id,
    projectId: selected.project.id, teamId: selected.team.id, spaceId: selected.space.id,
  } })
  await prisma.knowledgePageVersion.create({ data: {
    pageId: privateSibling.id, versionNumber: 1, authorId: other.id, authorType: 'user', body: 'Private source',
    basisScopes: { create: { organizationId: org.id, scopeType: 'user', scopeId: other.id } },
  } })
  const events: unknown[] = []
  let revokeAfterOverride = false
  const retargetPrisma = prisma.$extends({ query: { runDocumentSession: {
    async update({ args, query }) {
      const updated = await query(args)
      if (revokeAfterOverride && args.data.overrideSpaceId) await prisma.organizationMember.update({
        where: { organizationId_userId: { organizationId: org.id, userId: user.id } },
        data: { deactivatedAt: new Date() },
      })
      return updated
    },
  } } }) as unknown as PrismaClient
  const ctx = {
    actorContext: { actor: { actorId: user.id, actorType: 'user', roles: ['owner'] },
      actionContext: { requestId: randomUUID() },
      tenant: { organizationId: org.id, teamId: selected.team.id } } as AuthorizedActionContext,
    knowledge: {
      provider: createNativeKnowledgeProvider(prisma),
      buildViewer: async () => {
        const liveEntitlements = await resolveLiveEntitlements(prisma, { organizationId: org.id, userId: user.id })
        const viewer = await loadSpaceViewer(prisma, org.id, { actorType: 'user', actorId: user.id }, {
          liveEntitlements, teamId: selected.team.id,
        })
        return viewer
      },
    },
    publishSse: async (_threadId: string, _event: string, data: unknown) => { events.push(data) },
  }
  const retarget = (parentPageId: string) => retargetDocumentStream(retargetPrisma, ctx, {
    ...input, parentPageId, spaceId: selected.space.id,
  })
  const beforeOverride = await prisma.runDocumentSession.findUniqueOrThrow({ where: { id: session.id } })
  assert.deepEqual(await retarget(privateSibling.id), { kind: 'parent_not_found' })
  assert.equal((await prisma.runDocumentSession.findUniqueOrThrow({ where: { id: session.id } })).overrideParentPageId,
    beforeOverride.overrideParentPageId, 'a private-source parent cannot become an override')
  assert.deepEqual(events, [])
  const accepted = await retarget(selected.parent.id)
  assert.equal(accepted.kind, 'ok')
  if (accepted.kind === 'ok') assert.deepEqual(accepted.session.target, permitted)
  assert.deepEqual(events, [{ restricted: true, runId: run.id, sessionId: session.id }],
    'a readable destination for the actor is not a room-wide title grant')
  events.length = 0
  revokeAfterOverride = true
  assert.deepEqual(await retarget(selected.parent.id), { kind: 'space_forbidden' })
  assert.deepEqual(events, [], 'a post-admission revocation cannot publish target metadata')
  assert.deepEqual((await getThreadDocumentStream(prisma, input))?.session.target, empty)
})
