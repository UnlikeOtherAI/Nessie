import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { DocumentLinkedTicketsQuerySchema, DocumentLinkedTicketsSchema } from '@nessie/schemas'
import { registerTaskDocumentLinkRoutes } from '../src/routes/task-document-links.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { createRouteHarness } from './task-activity-route-harness.js'
import {
  createDocument, createTicket, readerFor, seedLink, seedLinkedTicketsWorld, teardownLinkedTicketsWorld,
  titlesFor, walk, type LinkedTicketsWorld, type Person,
} from './task-document-links-tickets-support.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const share = (world: LinkedTicketsWorld, pageId: string, spaceId: string, person: Person) =>
  world.prisma.knowledgePageShare.create({ data: { organizationId: world.organizationId, spaceId, pageId,
    granteeUserId: world.users[person], grantedByUserId: world.users.ada, access: 'view' } })

test('the page query takes a bounded size and only a position the read itself hands out', () => {
  assert.deepEqual(DocumentLinkedTicketsQuerySchema.parse({}), { limit: 20 })
  assert.equal(DocumentLinkedTicketsQuerySchema.parse({ limit: '50' }).limit, 50)
  for (const limit of ['0', '51', 'two']) assert.equal(DocumentLinkedTicketsQuerySchema.safeParse({ limit }).success, false)
  const after = `2026-10-21T09:10:00.000Z_${randomUUID()}`
  assert.equal(DocumentLinkedTicketsQuerySchema.parse({ after }).after, after)
  for (const bad of ['2026-10-21_x', `${randomUUID()}`, `2026-10-21T09:10:00Z_${randomUUID()}`]) {
    assert.equal(DocumentLinkedTicketsQuerySchema.safeParse({ after: bad }).success, false)
  }
  assert.equal(DocumentLinkedTicketsSchema.safeParse({ tickets: [{ taskId: randomUUID(), projectId: randomUUID(),
    title: null, status: 'shipped' }], more: false, next: null }).success, false)
})

dbTest('a member, a published-only reader and a share-only reader see exactly the tickets they may open', async () => {
  const world = await seedLinkedTicketsWorld()
  try {
    const { organizationId, projects, spaces, users } = world
    // Sam reads a Launch document only through a share.
    const plan = await createDocument(world, spaces.launchDocs, 'Launch plan')
    const samsTicket = await createTicket(world, projects.launch, 'Sam fixes the banner', 'sam')
    const teamTicket = await createTicket(world, projects.launch, 'Write the launch email')
    await seedLink(world, samsTicket, plan.id, 1)
    await seedLink(world, teamTicket, plan.id, 2)
    assert.deepEqual(await titlesFor(world, 'ada', 'a', plan.id), ['Write the launch email', 'Sam fixes the banner'])
    assert.equal(await titlesFor(world, 'sam', 'a', plan.id), 'DOCUMENT_NOT_FOUND')
    await share(world, plan.id, spaces.launchDocs, 'sam')
    assert.deepEqual(await titlesFor(world, 'sam', 'a', plan.id), ['Sam fixes the banner'])
    assert.equal(await titlesFor(world, 'pia', 'a', plan.id), 'DOCUMENT_NOT_FOUND')

    // Pam can read only the published version of a team-wide brief.
    const brief = await createDocument(world, spaces.everyone, 'Launch brief')
    await world.provider.publishPage({ organizationId, pageId: brief.id })
    const draft = await world.provider.updatePage(brief.id, { organizationId, body: '<p>Draft for Launch</p>',
      authorId: users.ada, authorType: 'user', basisScopes: [{ scopeType: 'project', scopeId: projects.launch }] })
    const draftId = draft?.latestVersion?.id
    assert.ok(draftId && draftId !== draft?.publishedVersionId, 'the draft is a version after the published one')
    const pamsTicket = await createTicket(world, projects.launch, 'Pam reviews the brief', 'pam')
    await seedLink(world, pamsTicket, brief.id, 3)
    await seedLink(world, teamTicket, brief.id, 4)
    assert.deepEqual(await titlesFor(world, 'ada', 'a', brief.id), ['Write the launch email', 'Pam reviews the brief'])
    // A link is the page's unversioned metadata, so like the ticket side it needs every version readable.
    assert.equal(await titlesFor(world, 'pam', 'a', brief.id), 'DOCUMENT_NOT_FOUND')
    await world.prisma.knowledgePageVersionBasisScope.deleteMany({ where: { versionId: draftId } })
    assert.deepEqual(await titlesFor(world, 'pam', 'a', brief.id), ['Pam reviews the brief'])
  } finally { await teardownLinkedTicketsWorld(world) }
})

dbTest('changing ticket, folder or team access changes the next read, and changing it back restores it', async () => {
  const world = await seedLinkedTicketsWorld()
  try {
    const { prisma, projects, spaces, teams, users } = world
    // Ticket access: Sam keeps the share and loses the ticket.
    const plan = await createDocument(world, spaces.launchDocs, 'Launch plan')
    await share(world, plan.id, spaces.launchDocs, 'sam')
    const samsTicket = await createTicket(world, projects.launch, 'Sam fixes the banner', 'sam')
    await seedLink(world, samsTicket, plan.id, 1)
    await prisma.task.update({ where: { id: samsTicket }, data: { assigneeUserId: null } })
    assert.deepEqual(await titlesFor(world, 'sam', 'a', plan.id), [])
    assert.deepEqual(await titlesFor(world, 'ada', 'a', plan.id), ['Sam fixes the banner'])
    await prisma.task.update({ where: { id: samsTicket }, data: { assigneeUserId: users.sam } })
    assert.deepEqual(await titlesFor(world, 'sam', 'a', plan.id), ['Sam fixes the banner'])

    // Folder access: a new descendant only the Ops audience may receive closes the folder to Launch's board.
    const folder = await createDocument(world, spaces.everyone, 'Policies', 'folder')
    const launchTicket = await createTicket(world, projects.launch, 'Launch checklist')
    const opsTicket = await createTicket(world, projects.ops, 'Ops runbook')
    await seedLink(world, launchTicket, folder.id, 2)
    await seedLink(world, opsTicket, folder.id, 3)
    assert.deepEqual(await titlesFor(world, 'ada', 'a', folder.id), ['Ops runbook', 'Launch checklist'])
    const child = await createDocument(world, spaces.everyone, 'Ops escalation', 'document', folder.id)
    await prisma.knowledgePageVersionBasisScope.create({ data: { versionId: child.latestVersion!.id,
      organizationId: world.organizationId, scopeType: 'project', scopeId: projects.ops } })
    assert.deepEqual(await titlesFor(world, 'ada', 'a', folder.id), ['Ops runbook'])
    await prisma.knowledgePageVersionBasisScope.deleteMany({ where: { versionId: child.latestVersion!.id } })
    assert.deepEqual(await titlesFor(world, 'ada', 'a', folder.id), ['Ops runbook', 'Launch checklist'])

    // Team access: Ops leaves team A, then the reader loses the team, and each comes back.
    await prisma.project.update({ where: { id: projects.ops }, data: { teamId: teams.b } })
    assert.deepEqual(await titlesFor(world, 'ada', 'a', folder.id), ['Launch checklist'])
    assert.equal(await titlesFor(world, 'ada', 'b', folder.id), 'DOCUMENT_NOT_FOUND')
    await prisma.project.update({ where: { id: projects.ops }, data: { teamId: teams.a } })
    assert.deepEqual(await titlesFor(world, 'ada', 'a', folder.id), ['Ops runbook', 'Launch checklist'])
    assert.equal(await walk(await readerFor(world, 'ada', 'a', { entitled: false }), folder.id), 'DOCUMENT_NOT_FOUND')
    assert.equal((await walk(await readerFor(world, 'ada', 'a'), folder.id) as unknown[]).length, 1)
  } finally { await teardownLinkedTicketsWorld(world) }
})

dbTest('sibling teams see nothing of each other, both ways, for a member and for the owner', async () => {
  const world = await seedLinkedTicketsWorld()
  try {
    const { projects, spaces } = world
    const handbook = await createDocument(world, spaces.everyone, 'Team A handbook')
    const guide = await createDocument(world, spaces.bravoDocs, 'Bravo guide')
    const aTicket = await createTicket(world, projects.launch, 'Review the handbook')
    const bTicket = await createTicket(world, projects.bravo, 'Bravo onboarding')
    await seedLink(world, aTicket, handbook.id, 1)
    await seedLink(world, bTicket, guide.id, 2)
    // Rows across the boundary, which no write path makes, still show nothing on either side.
    await seedLink(world, bTicket, handbook.id, 3)
    await seedLink(world, aTicket, guide.id, 4)
    for (const person of ['ada', 'owen'] as const) {
      assert.deepEqual(await titlesFor(world, person, 'a', handbook.id), ['Review the handbook'], person)
      assert.equal(await titlesFor(world, person, 'a', guide.id), 'DOCUMENT_NOT_FOUND', person)
    }
    for (const person of ['dev', 'owen'] as const) {
      assert.deepEqual(await titlesFor(world, person, 'b', guide.id), ['Bravo onboarding'], person)
      assert.equal(await titlesFor(world, person, 'b', handbook.id), 'DOCUMENT_NOT_FOUND', person)
    }
    assert.equal(await titlesFor(world, 'ada', 'a', randomUUID()), 'DOCUMENT_NOT_FOUND')
    assert.equal(await titlesFor(world, 'ada', 'a', 'not-a-page'), 'DOCUMENT_NOT_FOUND')
  } finally { await teardownLinkedTicketsWorld(world) }
})

dbTest('tickets a reader cannot open change nothing: results, order, more and continuation', async () => {
  const world = await seedLinkedTicketsWorld()
  try {
    const { projects, spaces } = world
    const notes = await createDocument(world, spaces.launchDocs, 'Release notes')
    await share(world, notes.id, spaces.launchDocs, 'sam')
    for (let step = 0; step < 5; step += 1) {
      const ticket = await createTicket(world, projects.launch, `Release step ${step + 1}`,
        step % 2 === 0 ? 'sam' : undefined)
      await seedLink(world, ticket, notes.id, 10 + step * 10)
    }
    const readers: [Person, 'a'][] = [['ada', 'a'], ['sam', 'a'], ['owen', 'a'], ['pia', 'a']]
    const read = async () => Promise.all(readers.map(async ([person, team]) => {
      const reader = await readerFor(world, person, team)
      return JSON.stringify([await walk(reader, notes.id, 2), await walk(reader, notes.id, 5)])
    }))
    const before = await read()

    // Hidden twins, newer than every readable link and between them: at least three pages of Protected
    // tickets, Ops tickets Ada and Owen may open but whose board cannot read the notes, and team B tickets.
    const twins: [string, number][] = [
      ...Array.from({ length: 7 }, (_, index): [string, number] => [projects.guarded, 60 + index]),
      [projects.guarded, 15], [projects.guarded, 35], [projects.ops, 5], [projects.ops, 45], [projects.ops, 100],
      [projects.bravo, 12], [projects.bravo, 99],
    ]
    for (const [projectId, minute] of twins) {
      await seedLink(world, await createTicket(world, projectId, `Hidden twin ${minute}`), notes.id, minute)
    }
    const after = await read()
    assert.deepEqual(after, before)

    const [ada, sam, owen, pia] = before.map((value) => JSON.parse(value) as [
      { tickets: { title: string }[]; more: boolean }[] | string,
      { tickets: { title: string }[]; more: boolean }[] | string,
    ])
    const shape = (pages: { tickets: { title: string }[]; more: boolean }[] | string | undefined) =>
      typeof pages === 'string' || !pages ? pages : pages.map((page) => [page.tickets.map((t) => t.title), page.more])
    assert.deepEqual(shape(ada?.[0]), [
      [['Release step 5', 'Release step 4'], true], [['Release step 3', 'Release step 2'], true],
      [['Release step 1'], false],
    ])
    // Exactly one page of readable rows says nothing more, though a newer hidden twin exists.
    assert.deepEqual(shape(ada?.[1]), [[['Release step 5', 'Release step 4', 'Release step 3',
      'Release step 2', 'Release step 1'], false]])
    assert.deepEqual(shape(owen?.[1]), shape(ada?.[1]))
    assert.deepEqual(shape(sam?.[0]), [[['Release step 5', 'Release step 3'], true], [['Release step 1'], false]])
    assert.deepEqual(pia, ['DOCUMENT_NOT_FOUND', 'DOCUMENT_NOT_FOUND'])
  } finally { await teardownLinkedTicketsWorld(world) }
})

dbTest('the document route asks the knowledge policy first and refuses missing, private and sibling-team pages alike',
  async () => {
    const prisma = new PrismaClient()
    const provider = createNativeKnowledgeProvider(prisma)
    const h = await createRouteHarness(prisma, [(app, deps) =>
      registerTaskDocumentLinkRoutes(app, { ...deps, knowledgeProvider: provider })])
    const { organizationId, projectId, memberId, outsiderId, secondMemberId, taskId } = h.ids
    const otherProject = await prisma.project.create({ data: { organizationId, name: `bravo-${randomUUID()}` } })
    try {
      await seedDefaultPolicies(prisma, organizationId, memberId)
      const space = (input: { projectId: string; teamId?: string; visibility: 'private' | 'organization' }) =>
        prisma.knowledgeSpace.create({ data: { organizationId, name: 'Space', createdBy: memberId, ...input } })
      const page = async (spaceId: string, title: string) => provider.createPage({ organizationId, spaceId, title,
        authorId: memberId, authorType: 'user', createdBy: memberId })
      const guide = await page((await space({ projectId, visibility: 'organization' })).id, 'Release guide')
      const linked = await h.app.inject({ method: 'POST', url: `/api/knowledge-base/tasks/${taskId}/links`,
        payload: { pageId: guide.id } })
      assert.equal(linked.statusCode, 200, linked.body)
      const read = (pageId: string, query = '') =>
        h.app.inject({ method: 'GET', url: `/api/knowledge-base/pages/${pageId}/tickets${query}` })

      const listed = await read(guide.id)
      assert.equal(listed.statusCode, 200, listed.body)
      assert.deepEqual(listed.json().data, {
        tickets: [{ taskId, projectId, title: 'Ticket', status: 'inbox' }], more: false, next: null,
      })
      // A team member outside the project reads the page but not the ticket: no row, no count, no "more".
      h.as(outsiderId)
      const outside = await read(guide.id)
      assert.equal(outside.statusCode, 200, outside.body)
      assert.deepEqual(outside.json().data, { tickets: [], more: false, next: null })

      const notes = await page((await space({ projectId, visibility: 'private' })).id, 'Private notes')
      const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Bravo' } })
      await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
      const bravo = await page((await space({ projectId: otherProject.id, teamId: otherTeam.id,
        visibility: 'organization' })).id, 'Bravo guide')
      const bravoTicket = await prisma.task.create({ data: { organizationId, projectId: otherProject.id, title: 'B' } })
      await prisma.taskDocumentLink.create({ data: { taskId: bravoTicket.id, pageId: bravo.id, createdBy: memberId } })
      h.as(secondMemberId)
      const missing = await read(randomUUID())
      assert.equal(missing.statusCode, 404)
      for (const pageId of [notes.id, bravo.id]) {
        const refused = await read(pageId)
        assert.equal(refused.statusCode, 404)
        assert.equal(refused.body, missing.body)
      }
      h.as(memberId)
      assert.equal((await read(notes.id)).statusCode, 200, 'the private page is readable to its creator')

      // The policy decides before the page is looked up, for a real page and a missing one alike.
      await prisma.policyRule.create({ data: { organizationId, scope: 'organization', scopeId: organizationId,
        resourceType: 'knowledge_page', action: 'view', effect: 'deny', priority: 100, createdBy: memberId,
        bindings: { create: { actorType: 'user', actorId: outsiderId } } } })
      h.as(outsiderId)
      const denied = await read(guide.id)
      assert.equal(denied.statusCode, 403)
      assert.equal((await read(randomUUID())).body, denied.body)
      h.as(secondMemberId)
      assert.equal((await read(guide.id)).json().data.tickets.length, 1)
      for (const query of ['?limit=0', '?limit=51', '?after=yesterday']) {
        assert.equal((await read(guide.id, query)).statusCode, 400, query)
      }
    } finally {
      await h.close()
      await prisma.project.deleteMany({ where: { id: otherProject.id } })
      await prisma.$disconnect()
    }
  })
