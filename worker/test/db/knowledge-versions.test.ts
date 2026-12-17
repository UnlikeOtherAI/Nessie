import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, ensureMyDocsSpace, type KnowledgePageRecord } from '@nessie/knowledge'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'

import { createKnowledgeAccess, type KnowledgeRouteDeps } from '../../../api/src/routes/knowledge-base-access.js'
import { registerKnowledgePageReadRoutes } from '../../../api/src/routes/knowledge-page-reads.js'
import { seedDefaultPolicies } from '../../../api/src/services/policy-seed.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'

/**
 * `kb_page_versions` against Postgres, beside the route it shares its version
 * reader with (`GET /api/v1/knowledge/pages/:pageId/versions`,
 * `readableKnowledgePageVersions` in `@nessie/knowledge`).
 *
 * Every list is asked of the route and of the tool for the same person and the
 * same selected team, and the versions must be the same, in the same order: a
 * member (Ben), a reader of one document's published version only (Pam), a
 * reader of one document only through a person-to-person share (Sam), a member
 * of the other team (Dev), and a member asking for the other team's document.
 */

type Person = 'ben' | 'pam' | 'sam' | 'owen' | 'dev'
type Side = 'a' | 'b'
type Provider = ReturnType<typeof createNativeKnowledgeProvider>
type PageKey = 'lamp' | 'rota' | 'notes' | 'history' | 'twinB'
type World = {
  organization: string
  people: Record<Person, string>
  teamA: string
  teamB: string
  projectA: string
  projectB: string
  protectedProject: string
  assistant: string
  rooms: Record<Side, string>
  spaceA: string
  spaceB: string
  myDocs: string
  rotaVersions: { published: string; draft: string }
}
type ToolAnswer = { ids: string[]; outputs: string[]; sink: ReturnType<typeof createConsumedSourceSink> }

const PEOPLE: readonly Person[] = ['ben', 'pam', 'sam', 'owen', 'dev']

const versionIdsOf = (output: string): string[] =>
  [...output.matchAll(/versionId=([0-9a-f-]{36}) versionNumber=\d+/gu)].map((match) => match[1]!)

const seedWorld = async (prisma: PrismaClient): Promise<World> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `kb-versions-${suffix}` } })
  const people = {} as Record<Person, string>
  for (const person of PEOPLE) {
    people[person] = (await prisma.user.create({
      data: { email: `kb-versions-${person}-${suffix}@test.local`, displayName: person },
    })).id
  }
  await prisma.organizationMember.createMany({ data: PEOPLE.map((person) => ({
    organizationId: organization.id, userId: people[person], role: person === 'owen' ? 'owner' : 'member',
  })) })
  const team = async (name: string) => {
    const project = await prisma.project.create({ data: { name, organizationId: organization.id } })
    const created = await prisma.team.create({ data: { name, projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: created.id } })
    return { projectId: project.id, teamId: created.id }
  }
  const a = await team('Harbour')
  const b = await team('Sister harbour')
  const protectedProject = (await prisma.project.create({ data: {
    name: 'Protected roster', organizationId: organization.id, teamId: a.teamId, visibility: 'protected',
  } })).id
  await prisma.teamMember.createMany({ data: [
    ...(['ben', 'pam', 'sam', 'owen'] as const).map((person) => ({ teamId: a.teamId, userId: people[person] })),
    ...(['dev', 'owen'] as const).map((person) => ({ teamId: b.teamId, userId: people[person] })),
  ] })
  await prisma.projectMember.createMany({ data: [
    ...(['ben', 'pam', 'sam'] as const).map((person) => ({ projectId: a.projectId, userId: people[person],
      role: 'member' as const })),
    { projectId: b.projectId, userId: people.dev, role: 'member' as const },
    { projectId: protectedProject, userId: people.ben, role: 'member' as const },
  ] })
  await seedDefaultPolicies(prisma, organization.id, people.owen)
  const assistant = (await prisma.agent.create({ data: {
    name: `Assistant ${suffix.slice(0, 6)}`, organizationId: organization.id, teamId: a.teamId, visibility: 'team',
  } })).id
  const room = async (side: Side) => (await prisma.channel.create({ data: {
    label: `assistant-${side}`, slug: `kb-versions-${side}-${suffix}`, organizationId: organization.id,
    teamId: side === 'a' ? a.teamId : b.teamId, projectId: side === 'a' ? a.projectId : b.projectId,
  } })).id
  return {
    organization: organization.id, people,
    teamA: a.teamId, teamB: b.teamId, projectA: a.projectId, projectB: b.projectId, protectedProject,
    assistant, rooms: { a: await room('a'), b: await room('b') },
    spaceA: '', spaceB: '', myDocs: '', rotaVersions: { published: '', draft: '' },
  }
}

const seedPages = async (
  prisma: PrismaClient, provider: Provider, world: World,
): Promise<Record<PageKey, KnowledgePageRecord>> => {
  world.spaceA = (await provider.createSpace({ organizationId: world.organization, projectId: world.projectA,
    teamId: world.teamA, name: 'Harbour documents', visibility: 'project', createdBy: world.people.ben })).id
  world.spaceB = (await provider.createSpace({ organizationId: world.organization, projectId: world.projectB,
    teamId: world.teamB, name: 'Sister harbour documents', visibility: 'project', createdBy: world.people.dev })).id
  world.myDocs = (await ensureMyDocsSpace(prisma, { organizationId: world.organization, projectId: world.projectA,
    teamId: world.teamA, userId: world.people.ben })).spaceId
  const create = (spaceId: string, projectId: string, title: string, body: string, author: Person = 'ben') =>
    provider.createPage({ organizationId: world.organization, projectId, spaceId, title, kind: 'document', body,
      createdBy: world.people[author], authorId: world.people[author], authorType: 'user' })

  const lamp = await create(world.spaceA, world.projectA, 'Lamp care', '<p>The lighthouse lamp is cleaned every week.</p>')
  // Published once, then redrafted from the protected roster: Ben reads both
  // versions, Pam and Sam only the published one — and so, for history, neither.
  const rota = await create(world.spaceA, world.projectA, 'Keeper rota', '<p>Lighthouse keeper rota for the winter.</p>')
  await provider.publishPage({ organizationId: world.organization, pageId: rota.id, actorUserId: world.people.ben })
  const redrafted = await provider.updatePage(rota.id, {
    organizationId: world.organization, versionIntent: 'version', authorId: world.people.ben, authorType: 'user',
    changeComment: 'Roster from the protected sheet',
    body: '<p>Lighthouse keeper rota drawn from the protected roster.</p>',
  })
  world.rotaVersions = { published: rota.latestVersion!.id, draft: redrafted!.latestVersion!.id }
  await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: world.organization,
    versionId: world.rotaVersions.draft, scopeType: 'project', scopeId: world.protectedProject } })
  // Ben's own notes, which Sam reaches only through a share.
  const notes = await create(world.myDocs, world.projectA, 'Notes for Sam', '<p>Lighthouse notes, first draft.</p>')
  await provider.publishPage({ organizationId: world.organization, actorUserId: world.people.ben,
    pageId: notes.id, expectedVersionId: notes.latestVersion!.id })
  await provider.updatePage(notes.id, { organizationId: world.organization, versionIntent: 'version',
    authorId: world.people.ben, authorType: 'user', body: '<p>Lighthouse notes, second draft.</p>' })
  await prisma.knowledgePageShare.create({ data: { organizationId: world.organization, pageId: notes.id,
    spaceId: world.myDocs, granteeUserId: world.people.sam, grantedByUserId: world.people.ben, access: 'view' } })
  // A history longer than one call lists, saved by two people.
  const history = await create(world.spaceA, world.projectA, 'Long history', '<p>Revision 1</p>')
  await prisma.knowledgePageVersion.createMany({ data: Array.from({ length: 53 }, (_, index) => ({
    pageId: history.id, versionNumber: index + 2, body: `<p>Revision ${index + 2}</p>`,
    authorType: 'user' as const, authorId: index % 2 ? world.people.ben : world.people.owen,
  })) })
  const twinB = await create(world.spaceB, world.projectB, 'Sister lighthouse',
    '<p>The sister harbour lighthouse lamp.</p>', 'dev')
  return { lamp, rota, notes, history, twinB }
}

/** The route's answer for this person in this team: the version ids, or the status it refused with. */
const routeVersions = async (
  prisma: PrismaClient, provider: Provider, world: World, person: Person, side: Side, pageId: string,
): Promise<string[] | { status: number }> => {
  const teamId = side === 'a' ? world.teamA : world.teamB
  const admission = createUoaHumanAdmission(prisma, { uoaConfigured: false } as never)
  const prepared = await prepareActorHumanAuthority(admission, {
    actionContext: { requestId: randomUUID(), teamId },
    actor: { actorId: world.people[person], actorType: 'user', roles: [person === 'owen' ? 'owner' : 'member'] },
    tenant: { organizationId: world.organization, teamId },
  } as AuthorizedActionContext)
  assert.equal(prepared.decision.status, 'allowed', `${person}:${side}`)
  const deps = {
    prisma, knowledgeProvider: provider, requireActorContext: () => prepared.actorContext,
  } as unknown as KnowledgeRouteDeps
  const app = Fastify({ logger: false })
  try {
    registerKnowledgePageReadRoutes(app, deps, createKnowledgeAccess(deps))
    const response = await app.inject({ method: 'GET', url: `/api/v1/knowledge/pages/${pageId}/versions` })
    return response.statusCode === 200
      ? (response.json().data as Array<{ id: string }>).map((version) => version.id)
      : { status: response.statusCode }
  } finally {
    await app.close()
  }
}

/** The tool's whole answer, every page of it, and the sink the run recorded while reading. */
const toolVersions = async (
  prisma: PrismaClient, world: World, person: Person, side: Side, pageId: string,
  personDisplays?: LivePersonDisplayResolver,
): Promise<ToolAnswer> => {
  const teamId = side === 'a' ? world.teamA : world.teamB
  const actorContext = await prepareLocalFixtureActor(prisma, {
    actor: { actorId: world.assistant, actorType: 'agent', roles: [] },
    actionContext: { effectiveUserId: world.people[person], requestId: randomUUID() },
    tenant: { organizationId: world.organization, teamId },
  } as AuthorizedActionContext)
  const sink = createConsumedSourceSink()
  const context = {
    actorContext, agentId: world.assistant, agentKind: 'personal_assistant',
    channel: { id: world.rooms[side], organizationId: world.organization, owningTeamId: teamId },
    consumedSources: sink, ledgerIdentity: null, prisma, realtimeTransport: { publishWs: async () => undefined },
    run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: randomUUID() },
    toolCallId: randomUUID(), ...(personDisplays ? { personDisplays } : {}),
  } as unknown as BuiltinToolRuntimeContext
  const ids: string[] = []
  const outputs: string[] = []
  let cursor: string | undefined
  do {
    const result = await executeBuiltinTool('kb_page_versions', { pageId, ...(cursor ? { cursor } : {}) }, context)
    assert.equal(result.success, true, result.output)
    outputs.push(result.output)
    ids.push(...versionIdsOf(result.output))
    cursor = /nextCursor=(\d+)/u.exec(result.output)?.[1]
  } while (cursor)
  return { ids, outputs, sink }
}

/** The versions the route gives this reader are exactly the versions the tool gives them. */
const versionsParity = async (
  prisma: PrismaClient, provider: Provider, world: World, person: Person, side: Side, pageId: string,
): Promise<string[] | null> => {
  const route = await routeVersions(prisma, provider, world, person, side, pageId)
  const tool = await toolVersions(prisma, world, person, side, pageId)
  if (!Array.isArray(route)) {
    assert.deepEqual(tool.ids, [], `${person}:${side} is refused versions by the route (${route.status})`)
    assert.match(tool.outputs.join('\n'), /Knowledge page not found|You do not have access to this knowledge page\./u)
    assert.doesNotMatch(tool.outputs.join('\n'), /Keeper|Notes|Lighthouse|Lamp|Sister|versionId=/u,
      `${person}:${side} is told nothing of the page`)
    assert.equal(tool.sink.size(), 0, 'nothing is recorded for a refused read')
    return null
  }
  assert.deepEqual(tool.ids, route, `${person}:${side} versions of ${pageId}`)
  return tool.ids
}

type Parts = { prisma: PrismaClient; provider: Provider; world: World; ids: Record<PageKey, KnowledgePageRecord> }

/** A fresh organisation per test, removed afterwards. */
const withWorld = async (t: { after: (fn: () => Promise<void>) => unknown }, run: (parts: Parts) => Promise<void>) => {
  const prisma = new PrismaClient()
  const world = await seedWorld(prisma)
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: world.organization } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(world.people) } } })
    await prisma.$disconnect()
  })
  const provider = createNativeKnowledgeProvider(prisma)
  await run({ prisma, provider, world, ids: await seedPages(prisma, provider, world) })
}

runDatabaseTest('kb_page_versions lists the route’s versions for a member, a published-only reader and a share-only reader', async (t) => {
  await withWorld(t, async ({ prisma, provider, world, ids }) => {
    // Ben reads every version: the route's two, newest first.
    assert.deepEqual(await versionsParity(prisma, provider, world, 'ben', 'a', ids.rota.id),
      [world.rotaVersions.draft, world.rotaVersions.published])
    assert.equal((await versionsParity(prisma, provider, world, 'ben', 'a', ids.lamp.id))?.length, 1)
    // Pam and Sam each read the rota's published version only. History is whole-page metadata, so the route
    // refuses them the list, and so does the tool.
    assert.equal(await versionsParity(prisma, provider, world, 'pam', 'a', ids.rota.id), null, 'Pam reads the published rota only')
    assert.equal(await versionsParity(prisma, provider, world, 'sam', 'a', ids.rota.id), null, 'Sam is outside the protected roster too')
    // Sam reaches Ben's notes through the share alone, and lists both versions; the share is Sam's alone.
    assert.equal((await versionsParity(prisma, provider, world, 'sam', 'a', ids.notes.id))?.length, 2, 'Sam reads the shared notes')
    assert.equal(await versionsParity(prisma, provider, world, 'pam', 'a', ids.notes.id), null, 'Pam has no share')
    assert.equal((await versionsParity(prisma, provider, world, 'pam', 'a', ids.lamp.id))?.length, 1, 'an ordinary page for Pam')
  })
})

runDatabaseTest('kb_page_versions keeps the team boundary: another team’s document lists nothing, as the route answers', async (t) => {
  await withWorld(t, async ({ prisma, provider, world, ids }) => {
    // Ben is not in team B: the route answers as for a missing page, and the tool names no version.
    assert.deepEqual(await routeVersions(prisma, provider, world, 'ben', 'a', ids.twinB.id), { status: 404 })
    assert.equal(await versionsParity(prisma, provider, world, 'ben', 'a', ids.twinB.id), null)
    // Dev, in team B, lists it; team A's rota is not Dev's to list.
    assert.equal((await versionsParity(prisma, provider, world, 'dev', 'b', ids.twinB.id))?.length, 1)
    assert.equal(await versionsParity(prisma, provider, world, 'dev', 'b', ids.rota.id), null)
    // A page that does not exist is refused by both.
    const missing = randomUUID()
    assert.deepEqual(await routeVersions(prisma, provider, world, 'ben', 'a', missing), { status: 404 })
    const tool = await toolVersions(prisma, world, 'ben', 'a', missing)
    assert.match(tool.outputs.join('\n'), /Knowledge page not found/u)
    assert.deepEqual(tool.ids, [])
    assert.equal(tool.sink.size(), 0)
  })
})

runDatabaseTest('kb_page_versions pages a long history newest first, and the pages together are the route’s list', async (t) => {
  await withWorld(t, async ({ prisma, provider, world, ids }) => {
    const route = await routeVersions(prisma, provider, world, 'ben', 'a', ids.history.id)
    assert.ok(Array.isArray(route))
    assert.equal(route.length, 54)
    const tool = await toolVersions(prisma, world, 'ben', 'a', ids.history.id)
    assert.deepEqual(tool.ids, route)
    assert.equal(tool.outputs.length, 2)
    assert.equal(versionIdsOf(tool.outputs[0]!).length, 50, 'the first call lists fifty')
    assert.match(tool.outputs[0]!, /54 versions, newest first\. Showing 1-50 nextCursor=5/u)
    assert.match(tool.outputs[0]!, /Older versions: call kb_page_versions again with cursor="5"\./u)
    assert.deepEqual(versionIdsOf(tool.outputs[1]!), route.slice(50))
    assert.match(tool.outputs[1]!, /Showing 51-54 nextCursor=none/u)
    // Each line carries what an answer about the change needs: which version, when, who, and its marks.
    assert.match(tool.outputs[0]!, new RegExp(
      `^1\\. versionId=${route[0]} versionNumber=54 saved \\d{4}-\\S+ by a person \\(userId=${world.people.owen}\\) \\[latest\\]$`, 'mu'))
    assert.match(tool.outputs[0]!, /^2\. versionId=\S+ versionNumber=53 saved \S+ by a person \(userId=\S+\)$/mu)
  })
})

runDatabaseTest('kb_page_versions names the author and the change where the directory and the author give them', async (t) => {
  await withWorld(t, async ({ prisma, world, ids }) => {
    // Without a directory an author is still identified: a person by userId.
    const bare = await toolVersions(prisma, world, 'ben', 'a', ids.rota.id)
    assert.match(bare.outputs[0]!, new RegExp(
      `^1\\. versionId=${world.rotaVersions.draft} versionNumber=2 saved \\S+ by a person \\(userId=${world.people.ben}\\) `
      + '\\[latest\\] — Roster from the protected sheet$', 'mu'))
    assert.match(bare.outputs[0]!, new RegExp(
      `^2\\. versionId=${world.rotaVersions.published} versionNumber=1 saved \\S+ by a person \\(userId=${world.people.ben}\\) \\[published\\]$`, 'mu'))
    assert.match(bare.outputs[0]!, /publishedVersionId=<uuid>|publishedVersionId=\S+/u)
    // Where the directory gives a name, the line says who, by name.
    const named = await toolVersions(prisma, world, 'ben', 'a', ids.rota.id, {
      resolve: async (_client, input) => input.userIds.map((userId) => ({ userId, displayName: 'Benjamin Harbour' })),
    } as unknown as LivePersonDisplayResolver)
    assert.equal((named.outputs[0]!.match(/by Benjamin Harbour/gu) ?? []).length, 2)
    assert.doesNotMatch(named.outputs[0]!, /userId=/u)
  })
})

runDatabaseTest('kb_page_versions records the page’s home and the versions it returned before the list reaches the model', async (t) => {
  await withWorld(t, async ({ prisma, world, ids }) => {
    const rota = await toolVersions(prisma, world, 'ben', 'a', ids.rota.id)
    const scopes = rota.sink.list().map((scope) => `${scope.scopeType}:${scope.scopeId}`)
    assert.ok(scopes.includes(`project:${world.projectA}`), 'the space the page lives in')
    assert.ok(scopes.includes(`project:${world.protectedProject}`), 'the draft version’s own basis')
    assert.deepEqual(rota.sink.admittedVersions?.().map((version) => version.id).sort(),
      [world.rotaVersions.draft, world.rotaVersions.published].sort())

    // A long history records every version the two pages returned, once.
    const history = await toolVersions(prisma, world, 'ben', 'a', ids.history.id)
    assert.equal(new Set(history.sink.admittedVersions?.().map((version) => version.id)).size, 54)

    // The share that admitted Sam is no scope of its own: what she read is the page and its versions.
    const notes = await toolVersions(prisma, world, 'sam', 'a', ids.notes.id)
    assert.deepEqual(notes.sink.admittedVersions?.().map((version) => version.id).sort(), [...notes.ids].sort())
  })
})
