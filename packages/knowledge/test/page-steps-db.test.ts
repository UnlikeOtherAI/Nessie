import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { readPageSteps } from '../src/page-steps.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (t: test.TestContext, title: string) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const email = `steps-${suffix}@test.local`
  const organization = await prisma.organization.create({ data: { name: `page-steps-${suffix}` } })
  const organizationId = organization.id
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { email } })
    await prisma.$disconnect()
  })
  const person = await prisma.user.create({ data: { displayName: email, email } })
  const project = await prisma.project.create({ data: { name: `steps-${suffix}`, organizationId } })
  const space = await prisma.knowledgeSpace.create({ data: {
    createdBy: person.id, name: `steps-${suffix}`, organizationId, projectId: project.id, visibility: 'project',
  } })
  const provider = createNativeKnowledgeProvider(prisma, {})
  const bytes = async (name: string) => (await prisma.attachment.create({ data: {
    id: randomUUID(), filename: title, kind: 'file', mime: 'text/html', organizationId, sizeBytes: 1n,
    storageKey: `page-steps/${name}-${randomUUID()}`, uploaderId: person.id,
  } })).id
  const as = { authorId: person.id, authorType: 'user' as const, organizationId }
  const page = await provider.createPage({
    ...as, attachmentId: await bytes('first'), createdBy: person.id, kind: 'file', projectId: project.id,
    spaceId: space.id, title,
  })
  /** The person types: `end` closes the sitting, as leaving the page does. */
  const types = async (name: string, end = false) => provider.addFileVersion({
    ...as, attachmentId: await bytes(name), pageId: page.id, versionIntent: end ? 'version' : 'autosave',
  })
  const designs = async (note: string) => provider.addFileVersion({
    attachmentId: await bytes(note), authorId: randomUUID(), authorType: 'agent', changeComment: note, keepStep: true,
    organizationId, pageId: page.id,
  })
  const steps = () => readPageSteps(prisma, { disclosureViewer: null, organizationId, pageId: page.id })
  const goTo = async (versionId: string) =>
    provider.restoreVersion({ ...as, keepStep: true, pageId: page.id, versionId })
  const shown = async () => {
    const head = await prisma.knowledgePageVersion.findFirstOrThrow({
      where: { pageId: page.id, supersededDraft: false },
    })
    const { storageKey } = await prisma.attachment.findUniqueOrThrow({ where: { id: head.attachmentId! } })
    return storageKey.split('/')[1]!.split('-')[0]
  }
  return { designs, goTo, page, shown, steps, types }
}

dbTest('one sitting at a web page is one step, and leaves the page it began from', async (t) => {
  const s = await seed(t, 'site.html')
  const uploaded = s.page.latestVersion!.id
  assert.deepEqual(await s.steps(), { undo: null, redo: null })

  await s.types('a')
  await s.types('ab')
  const first = await s.types('abc', true)
  assert.equal((await s.steps()).undo?.versionId, uploaded)

  await s.types('d')
  const second = await s.types('de', true)
  assert.equal((await s.steps()).undo?.versionId, first!.id)
  assert.notEqual(second!.id, first!.id)
})

dbTest('undo and redo go through what a person and the designer did, in order', async (t) => {
  const s = await seed(t, 'site.html')
  await s.types('typed', true)
  await s.designs('designed')
  await s.types('after', true)
  for (const place of ['designed', 'typed', 'first']) {
    await s.goTo((await s.steps()).undo!.versionId)
    assert.equal(await s.shown(), place)
  }
  assert.equal((await s.steps()).undo, null)
  for (const place of ['typed', 'designed', 'after']) {
    await s.goTo((await s.steps()).redo!.versionId)
    assert.equal(await s.shown(), place)
  }
  assert.equal((await s.steps()).redo, null)
})

dbTest('any other file keeps one open draft', async (t) => {
  const s = await seed(t, 'notes.txt')
  const typed = await s.types('a', true)
  assert.equal(typed!.id, s.page.latestVersion!.id)
})
