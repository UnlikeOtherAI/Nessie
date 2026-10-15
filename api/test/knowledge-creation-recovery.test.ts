import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import Fastify from 'fastify'
import { PrismaClient, type Prisma } from '@prisma/client'
import { createNativeKnowledgeProvider, type NativeKnowledgeProviderOptions } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerKnowledgeBaseRoutes } from '../src/routes/knowledge-base.js'
import { knowledgeCreationHashes } from '../src/services/knowledge-page-creations.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (
  t: TestContext, options: NativeKnowledgeProviderOptions = {}, onReceiptLockAttempt?: () => void,
) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `creation-recovery-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@test.local`, displayName: 'Writer' } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } }
  for (const action of ['create', 'view', 'edit', 'approve'] as const) {
    await prisma.policyRule.create({ data: { organizationId: org.id, scope: 'organization', scopeId: org.id,
      resourceType: 'knowledge_page', action, effect: 'allow', createdBy: user.id,
      bindings: { create: { actorType: 'role', actorId: '*' } } } })
  }
  const space = await prisma.knowledgeSpace.create({ data: {
    organizationId: org.id, projectId: project.id, teamId: team.id, createdBy: user.id, name: 'Docs',
    visibility: 'organization',
  } })
  const provider = createNativeKnowledgeProvider(prisma, options)
  const routePrisma = onReceiptLockAttempt ? new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction((tx) =>
      work(new Proxy(tx, { get(client, method) {
        if (method !== '$executeRaw') return Reflect.get(client, method)
        return (...args: Parameters<typeof client.$executeRaw>) => {
          if (typeof args[1] === 'string' && args[1].startsWith('{')) onReceiptLockAttempt()
          return client.$executeRaw(...args)
        }
      } })))
  } }) : prisma
  const app = Fastify()
  const deps = { prisma: routePrisma, knowledgeProvider: provider, requireActorContext: () => actor }
  registerKnowledgeBaseRoutes(app, deps as unknown as Parameters<typeof registerKnowledgeBaseRoutes>[1])
  t.after(async () => {
    await app.close()
    await prisma.knowledgePageCreationReceipt.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const create = (key: string, payload: Record<string, unknown>) => app.inject({ method: 'POST',
    url: `/api/knowledge-base/spaces/${space.id}/pages`, headers: { 'idempotency-key': key }, payload })
  const receipt = (key: string) => app.inject({ method: 'GET',
    url: `/api/knowledge-base/spaces/${space.id}/page-creations/${key}` })
  return { prisma, org, user, project, team, actor, space, app, provider, create, receipt }
}

for (const outcome of ['commit', 'rollback'] as const) {
  dbTest(`a recovery GET waits for in-flight creation ${outcome} before resolving an unknown outcome`, async (t) => {
    let entered!: () => void, release!: () => void, reading!: () => void
    const writing = new Promise<void>((resolve) => { entered = resolve })
    const barrier = new Promise<void>((resolve) => { release = resolve })
    const readAttempt = new Promise<void>((resolve) => { reading = resolve })
    let attempts = 0
    const { create, receipt } = await seed(t, { onVersionCreated: async () => {
      entered(); await barrier
      if (outcome === 'rollback') throw new Error('Controlled rollback')
    } }, () => { attempts += 1; if (attempts === 2) reading() })
    const key = randomUUID()
    const creating = create(key, { title: 'Pending original', body: '<p>Original words</p>' })
    await Promise.race([writing, creating.then(() => { throw new Error('Creation missed its write barrier') })])
    let returned = false
    const recovering = receipt(key).then((response) => { returned = true; return response })
    await readAttempt
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    assert.equal(returned, false, 'recovery cannot report absence before the initial transaction settles')
    release()
    const [created, recovered] = await Promise.all([creating, recovering])
    assert.equal(created.statusCode, outcome === 'commit' ? 201 : 400, created.body)
    assert.equal(recovered.statusCode, outcome === 'commit' ? 200 : 404, recovered.body)
    if (outcome === 'commit') assert.equal(recovered.json().data.page.id, created.json().data.id)
    else assert.equal(recovered.json().error.code, 'KNOWLEDGE_CREATION_NOT_FOUND')
  })
}

dbTest('lost create response and concurrent remount retry converge on one authorized page and one version event', async (t) => {
  let versions = 0
  const fixture = await seed(t, { onVersionCreated: async () => { versions += 1 } })
  const { prisma, org, create, receipt, provider } = fixture
  const key = randomUUID(), body = { title: 'Poznámky', body: '<p>Nový text bez ztráty</p>', labels: ['Žluťoučký'] }
  assert.equal((await receipt(key)).statusCode, 404)
  const responses = await Promise.all([create(key, body), create(key.toUpperCase(), body)])
  for (const response of responses) assert.equal(response.statusCode, 201, response.body)
  const page = responses[0]!.json().data
  assert.equal(responses[1]!.json().data.id, page.id)
  assert.equal(versions, 1)
  assert.equal(await prisma.knowledgePage.count({ where: { organizationId: org.id } }), 1)
  const proof = (await receipt(key)).json().data
  assert.equal(proof.page.id, page.id)
  assert.equal(proof.creation.createdRevision, 0)
  assert.equal(proof.creation.createdVersionId, page.latestVersion.id)
  assert.equal(proof.creation.contentHash, knowledgeCreationHashes(body).contentHash)
  assert.equal(proof.creation.key, key)
  await provider.updatePage(page.id, { organizationId: org.id, authorId: fixture.user.id, authorType: 'user',
    body: '<p>Later writer</p>', expectedRevision: 0 })
  const current = (await receipt(key)).json().data
  assert.equal(current.page.revision, 1)
  assert.equal(current.creation.createdRevision, 0)
  assert.equal(current.creation.createdVersionId, page.latestVersion.id)
  const changed = await create(key, { ...body, body: '<p>New local words</p>' })
  assert.equal(changed.statusCode, 409, changed.body)
  assert.equal(changed.json().error.code, 'KNOWLEDGE_CREATION_CONFLICT')
  assert.equal(changed.json().error.details.pageId, page.id)
  assert.equal(await prisma.knowledgePage.count({ where: { organizationId: org.id } }), 1)
})

dbTest('failed creation rolls back its receipt and hooks; retained tombstones refuse resurrection', async (t) => {
  let fail = true
  const { prisma, org, create, receipt } = await seed(t, { onVersionCreated: async () => {
    if (fail) throw new Error('Controlled version event failure')
  } })
  const key = randomUUID(), body = { title: 'Recoverable', body: '<p>Keep this</p>' }
  assert.equal((await create(key, body)).statusCode, 400)
  assert.equal(await prisma.knowledgePageCreationReceipt.count({ where: { organizationId: org.id } }), 0)
  assert.equal(await prisma.knowledgePage.count({ where: { organizationId: org.id } }), 0)
  fail = false
  const created = await create(key, body)
  assert.equal(created.statusCode, 201, created.body)
  const pageId = created.json().data.id
  await prisma.knowledgePage.update({ where: { id: pageId }, data: { deletedAt: new Date() } })
  assert.equal((await receipt(key)).statusCode, 410)
  assert.equal((await create(key, body)).statusCode, 410)
  await prisma.knowledgePage.delete({ where: { id: pageId } })
  await prisma.knowledgePageCreationReceipt.updateMany({ where: { organizationId: org.id },
    data: { createdAt: new Date('2000-01-01') } })
  assert.equal((await receipt(key)).statusCode, 410)
  assert.equal((await create(key, body)).statusCode, 410)
  assert.equal(await prisma.knowledgePage.count({ where: { organizationId: org.id } }), 0)
})

dbTest('receipts are scoped to actor and selected team; conflict details require current page authorization', async (t) => {
  const { prisma, org, actor, project, create, receipt, space } = await seed(t)
  const key = randomUUID(), body = { title: 'Private original' }
  const created = await create(key, body)
  assert.equal(created.statusCode, 201, created.body)
  const originalTeamId = actor.tenant.teamId
  actor.tenant.teamId = randomUUID()
  const absent = await receipt(key)
  assert.equal(absent.statusCode, 404)
  assert.equal(absent.json().error.code, 'KNOWLEDGE_CREATION_NOT_FOUND')
  assert.equal((await create(key, body)).statusCode, 404)
  actor.tenant.teamId = originalTeamId
  const siblingProject = await prisma.project.create({ data: { organizationId: org.id, name: 'Sibling' } })
  const sibling = await prisma.team.create({ data: { projectId: siblingProject.id, name: 'Sibling' } })
  const siblingSpace = await prisma.knowledgeSpace.create({ data: {
    organizationId: org.id, projectId: siblingProject.id, teamId: sibling.id, createdBy: actor.actor.actorId, name: 'Sibling',
  } })
  await prisma.knowledgePage.update({ where: { id: created.json().data.id },
    data: { spaceId: siblingSpace.id, projectId: siblingProject.id, teamId: sibling.id } })
  const hidden = await create(key, { title: 'Mismatch' })
  assert.equal(hidden.statusCode, 404, hidden.body)
  assert.equal(hidden.json().error.details, undefined)
  assert.equal((await receipt(key)).statusCode, 404)
  assert.notEqual(project.id, siblingProject.id)
  assert.notEqual(space.id, siblingSpace.id)
})

dbTest('human publication requires the known revision and exact version; replay announces once', async (t) => {
  let publications = 0
  const { create, app, provider, org, user } = await seed(t, {
    onPagePublished: async () => { publications += 1 },
  })
  const first = await create(randomUUID(), { title: 'Publish', body: '<p>Approved words</p>' })
  assert.equal(first.statusCode, 201, first.body)
  const page = first.json().data
  const publish = (revision: number, versionId: string) => app.inject({ method: 'POST',
    url: `/api/knowledge-base/pages/${page.id}/publish`, headers: { 'if-match': String(revision) },
    payload: { expectedVersionId: versionId } })
  assert.equal((await publish(0, page.latestVersion.id)).statusCode, 200)
  assert.equal((await publish(0, page.latestVersion.id)).statusCode, 200)
  assert.equal(publications, 1)
  assert.equal((await provider.getPage(org.id, page.id))!.revision, 0)
  const changed = await provider.updatePage(page.id, {
    organizationId: org.id, authorId: user.id, authorType: 'user', body: '<p>New author</p>', expectedRevision: 0,
  })
  const stale = await publish(0, page.latestVersion.id)
  assert.equal(stale.statusCode, 409, stale.body)
  assert.equal(stale.json().error.code, 'KNOWLEDGE_PAGE_REVISION_CONFLICT')
  assert.equal((await publish(1, page.latestVersion.id)).statusCode, 409)
  assert.equal((await publish(1, changed!.latestVersion!.id)).statusCode, 200)
  assert.equal(publications, 2)
})

dbTest('omitted move position appends under the tree lock and same-parent replay preserves guarded revision', async (t) => {
  const { create, app, prisma, org, space, provider } = await seed(t)
  const folder = (await create(randomUUID(), { title: 'Folder', kind: 'folder' })).json().data
  const folderReceiptKey = randomUUID()
  const emptyFolder = await create(folderReceiptKey, { title: 'Empty', kind: 'folder' })
  assert.equal(emptyFolder.statusCode, 201, emptyFolder.body)
  const sibling = (await create(randomUUID(), { title: 'Existing', parentPageId: folder.id, position: 40 })).json().data
  const a = (await create(randomUUID(), { title: 'A' })).json().data
  const b = (await create(randomUUID(), { title: 'B' })).json().data
  const move = (id: string, revision: number, parentPageId: string) => app.inject({ method: 'POST',
    url: `/api/knowledge-base/pages/${id}/move`, headers: { 'if-match': String(revision) }, payload: { parentPageId } })
  const moved = await Promise.all([move(a.id, 0, folder.id), move(b.id, 0, folder.id)])
  for (const response of moved) assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(moved.map((response) => response.json().data.position).sort(), [41, 42])
  const replay = await move(a.id, 1, folder.id)
  assert.equal(replay.statusCode, 200, replay.body)
  assert.equal(replay.json().data.revision, 1)
  assert.equal((await move(a.id, 0, folder.id)).statusCode, 409)
  assert.equal((await provider.getPage(org.id, sibling.id))!.position, 40)
  assert.equal(await prisma.knowledgePage.count({ where: { spaceId: space.id, parentPageId: folder.id } }), 3)
})

dbTest('explicit same-folder reorder preserves content and a stale move cannot replace its destination', async (t) => {
  const { create, app, provider, org } = await seed(t)
  const folder = (await create(randomUUID(), { title: 'Selected folder', kind: 'folder' })).json().data
  const other = (await create(randomUUID(), { title: 'Other folder', kind: 'folder' })).json().data
  await create(randomUUID(), { title: 'Existing sibling', parentPageId: folder.id, position: 40 })
  const page = (await create(randomUUID(), { title: 'Keep content', body: '<p>Original words</p>' })).json().data
  const move = (revision: number, parentPageId: string, position?: number) => app.inject({ method: 'POST',
    url: `/api/knowledge-base/pages/${page.id}/move`, headers: { 'if-match': String(revision) },
    payload: { parentPageId, ...(position === undefined ? {} : { position }) } })

  const appended = await move(0, folder.id)
  assert.equal(appended.statusCode, 200, appended.body)
  assert.equal(appended.json().data.parentPageId, folder.id)
  assert.equal(appended.json().data.position, 41)
  assert.equal(appended.json().data.revision, 1)

  const reordered = await move(1, folder.id, 0)
  assert.equal(reordered.statusCode, 200, reordered.body)
  assert.equal(reordered.json().data.position, 0)
  assert.equal(reordered.json().data.revision, 2)

  const stale = await move(1, other.id, 99)
  assert.equal(stale.statusCode, 409, stale.body)
  assert.equal(stale.json().error.code, 'KNOWLEDGE_PAGE_REVISION_CONFLICT')
  assert.equal(stale.json().error.details.currentRevision, 2)
  const intact = await provider.getPage(org.id, page.id)
  assert.ok(intact)
  assert.equal(intact.parentPageId, folder.id)
  assert.equal(intact.position, 0)
  assert.equal(intact.revision, 2)
  assert.equal(intact.latestVersion!.id, page.latestVersion.id)
  assert.equal(intact.latestVersion!.body, '<p>Original words</p>')
})
