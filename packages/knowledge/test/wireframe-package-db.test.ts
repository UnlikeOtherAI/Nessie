import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { parseDocumentPackage } from '@nessie/schemas'
import { linkedWireframe } from './linked-wireframe-fixture.mjs'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { editDocumentPackage } from '../src/package-edits.js'
import { KnowledgePageRevisionConflictError } from '../src/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('package edits serialize, invalid edits roll back, and restoring advances the live revision', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `wireframes-${randomUUID()}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { name: 'Wireframes', organizationId: organization.id } })
  const space = await prisma.knowledgeSpace.create({ data: {
    name: 'Wireframes', organizationId: organization.id, projectId: project.id,
    createdBy: 'fixture-person', visibility: 'project',
  } })
  const notified: number[] = []
  const committedAtNotification: number[] = []
  let notificationOffline = false
  const provider = createNativeKnowledgeProvider(prisma, { onPackageChanged: async event => {
    const committed = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: event.pageId } })
    committedAtNotification.push(committed.revision)
    notified.push(event.revision)
    if (notificationOffline) throw new Error('notification transport disconnected')
  } })
  const author = { authorId: 'fixture-person', authorType: 'user' as const }
  const content = linkedWireframe({ title: 'Website', home: 'Home', about: 'About', footer: 'Shared footer' })
  const page = await provider.createPage({ ...author, organizationId: organization.id,
    projectId: project.id, spaceId: space.id, createdBy: author.authorId, kind: 'package',
    title: 'Website', body: JSON.stringify(content) })
  assert.equal(page.status, 'published')
  assert.ok(page.latestVersion)
  const firstVersionId = page.latestVersion.id
  const edits = await Promise.allSettled(['First footer', 'Second footer'].map(replace =>
    editDocumentPackage(provider, page, { ...author, delta: { revision: page.revision,
      operations: [{ type: 'edit_file', path: 'content/components/footer.yaml', find: 'Shared footer', replace }] } })))
  assert.equal(edits.filter(result => result.status === 'fulfilled').length, 1)
  const rejected = edits.find(result => result.status === 'rejected')
  assert.ok(rejected?.status === 'rejected' && rejected.reason instanceof KnowledgePageRevisionConflictError)
  const saved = await provider.getPage(organization.id, page.id)
  assert.ok(saved?.latestVersion?.body)
  assert.equal(saved.revision, page.revision + 1)
  const count = () => prisma.knowledgePageVersion.count({ where: { pageId: page.id } })
  assert.equal(await count(), 2, 'the losing edit must not append a version')
  const exact = await provider.listVersions(organization.id, page.id, firstVersionId)
  assert.deepEqual(exact.map(version => version.id), [firstVersionId])
  assert.deepEqual(await provider.listVersions(randomUUID(), page.id, firstVersionId), [])
  assert.deepEqual(await provider.listVersions(organization.id, randomUUID(), firstVersionId), [])
  await assert.rejects(editDocumentPackage(provider, saved, { ...author,
    delta: { revision: saved.revision, operations: [{ type: 'delete_file', path: 'content/templates.yaml' }] },
  }), /templates/)
  assert.equal(await count(), 2)
  assert.equal((await provider.getPage(organization.id, page.id))?.revision, saved.revision)
  await assert.rejects(provider.updatePage(page.id, { ...author, organizationId: organization.id,
    body: JSON.stringify(content) }), /revision/i)
  const restored = await provider.restoreVersion({ ...author, organizationId: organization.id,
    pageId: page.id, versionId: firstVersionId })
  assert.ok(restored?.latestVersion?.body)
  assert.equal(restored.revision, saved.revision + 1)
  assert.equal(restored.status, 'published')
  assert.deepEqual(parseDocumentPackage(restored.latestVersion.body), content)
  assert.deepEqual(notified, [saved.revision, restored.revision], 'ordinary restore also invalidates open previews')
  await assert.rejects(editDocumentPackage(provider, saved, { ...author,
    delta: { revision: saved.revision, operations: [{ type: 'set_mode', mode: 'line' }] },
  }), KnowledgePageRevisionConflictError)
  notificationOffline = true
  const changed = await editDocumentPackage(provider, restored, { ...author,
    delta: { revision: restored.revision, operations: [{ type: 'set_mode', mode: 'line' }] },
  })
  assert.equal(parseDocumentPackage(changed.latestVersion!.body!).settings.mode, 'line')
  assert.equal(changed.revision, restored.revision + 1, 'a notification outage cannot roll back a committed edit')
  assert.deepEqual(committedAtNotification, notified, 'every notification observes its committed revision')
})
