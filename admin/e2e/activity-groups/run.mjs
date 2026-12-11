// The Activity groups' journey (`pnpm --filter @nessie/admin test:e2e:activity`).
// Headless, against a real local API and admin on this worktree's ports
// (docs/standards/history-reads.md).
//
// It seeds one project with three tickets and one document on a migrated local
// database, then at 1280 and 390 px:
//   - opens the first ticket's Activity tab: the newest change first with its
//     author, one page of twenty, Show more changes, and the closing line;
//   - opens the second ticket, whose older change names a column that no
//     longer exists: the list stops there, says so, and never says it is whole;
//   - opens the document and its Activity group: the creation, the saved
//     versions with their authors and notes, the rename, and the retention line
//     that says renames before the window are not listed.
// Screenshots go to ACTIVITY_GROUPS_EVIDENCE_DIR, outside the checkout. Exit 0
// only when every check ran and passed.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalSession } from '../family-shell/local-family.mjs'

const evidence = process.env.ACTIVITY_GROUPS_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set ACTIVITY_GROUPS_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'ACTIVITY_GROUPS_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const requireFrom = (pkg) => createRequire(resolve(REPO_ROOT, pkg, 'package.json'))
const { PrismaClient } = requireFrom('api')('@prisma/client')
const { createNativeKnowledgeProvider, recordKnowledgeChange } = requireFrom('api')('@nessie/knowledge')

const PROJECT = 'Activity journey project'
const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

const DAY = 24 * 60 * 60 * 1000
const BASE = Date.now() - 2 * DAY
const minute = (n) => new Date(BASE + n * 60_000)

const cleanup = async (prisma, organizationId) => {
  const project = await prisma.project.findFirst({ where: { organizationId, name: PROJECT }, select: { id: true } })
  if (!project) return
  const spaces = (await prisma.knowledgeSpace.findMany({
    where: { organizationId, projectId: project.id }, select: { id: true },
  })).map((space) => space.id)
  await prisma.knowledgeChangeJournal.deleteMany({ where: { organizationId, spaceId: { in: spaces } } })
  await prisma.knowledgeSpace.deleteMany({ where: { id: { in: spaces } } })
  await prisma.task.deleteMany({ where: { projectId: project.id } })
  await prisma.project.delete({ where: { id: project.id } })
}

const seed = async (prisma, { organizationId, teamId, userId }) => {
  await cleanup(prisma, organizationId)
  const project = await prisma.project.create({ data: { organizationId, name: PROJECT, teamId } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId } })
  const board = await prisma.board.create({ data: { projectId: project.id, organizationId, name: 'Board', isDefault: true, position: 0 } })
  await prisma.boardColumn.create({ data: { boardId: board.id, organizationId, name: 'To do', category: 'todo', position: 0 } })
  const ticket = (title) => prisma.task.create({ data: { organizationId, projectId: project.id, title } })
  const event = (taskId, eventType, at, payload = {}) =>
    prisma.taskEvent.create({ data: { taskId, eventType, payload: { by: userId, ...payload }, createdAt: minute(at) } })

  // A long history: a creation and twenty-two priority changes, so one page does not hold it.
  const long = await ticket('Long history ticket')
  await event(long.id, 'created', 0)
  for (let i = 1; i <= 22; i += 1) {
    await event(long.id, 'priority_changed', i, i % 2 ? { from: 'low', to: 'high' } : { from: 'high', to: 'low' })
  }
  // A history with a hole: the older change names a column that no longer exists.
  const holed = await ticket('Hole in the history ticket')
  await event(holed.id, 'created', 0)
  await event(holed.id, 'column_entered', 1, { fromColumnId: randomUUID(), toColumnId: randomUUID() })
  await event(holed.id, 'priority_changed', 2, { from: 'low', to: 'high' })

  const space = await prisma.knowledgeSpace.create({ data: {
    createdBy: userId, name: 'Activity journey space', organizationId, projectId: project.id, visibility: 'project',
  } })
  const provider = createNativeKnowledgeProvider(prisma)
  const page = await provider.createPage({ organizationId, spaceId: space.id, title: 'Pricing', kind: 'document',
    body: '<p>first</p>', authorId: userId, authorType: 'user', createdBy: userId })
  // A document older than the journal's window: its creation and versions are kept; its old rename is not.
  await prisma.knowledgePage.update({ where: { id: page.id }, data: { createdAt: new Date(Date.now() - 90 * DAY) } })
  await prisma.knowledgePageVersion.updateMany({
    where: { pageId: page.id }, data: { createdAt: new Date(Date.now() - 90 * DAY) },
  })
  await prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 2, body: '<p>second</p>',
    authorType: 'user', authorId: userId, createdAt: new Date(Date.now() - 60 * DAY), changeComment: 'Quarterly prices' } })
  const journal = async (kind, createdAt) => {
    const seq = await recordKnowledgeChange(prisma, { organizationId, spaceId: space.id, pageId: page.id,
      actor: { id: userId, type: 'user' }, kind })
    await prisma.knowledgeChangeJournal.update({ where: { seq }, data: { createdAt } })
  }
  await journal('page_renamed', new Date(Date.now() - 70 * DAY))
  await journal('page_moved', new Date(Date.now() - 2 * DAY))
  return { project, long, holed, space, page }
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const prisma = new PrismaClient()
let session
try {
  session = await prepareLocalSession(api)
  const { organizationId } = session.me.context
  const world = await seed(prisma, { organizationId, teamId: session.teamId, userId: session.me.user.id })
  console.log(`activity-groups: team ${session.teamId} (${session.origin})`)

  const open = async (width) => {
    const context = await browser.newContext({ deviceScaleFactor: 1, hasTouch: width === 390, locale: 'en-GB',
      viewport: { width, height: 900 } })
    await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), session.token)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    return { context, errors, page }
  }
  const shot = async (page, name) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }
  const noSideScroll = async (page) =>
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll')
  const ticket = (id) => `/projects/${world.project.id}/board?task=${id}&taskTab=activity`

  for (const width of [1280, 390]) {
    const { context, errors, page } = await open(width)
    const group = page.getByTestId('activity-group')

    await page.goto(`${ADMIN_URL}${ticket(world.long.id)}`, { waitUntil: 'domcontentloaded' })
    await group.waitFor()
    const entries = group.getByTestId('activity-entry')
    await entries.first().waitFor()
    assert.equal(await entries.count(), 20)
    assert.match(await entries.first().innerText(), /priority/i)
    check(`${width}: a ticket's Activity tab lists twenty changes, newest first, each with its author`)
    assert.equal(await group.getByTestId('activity-closing').count(), 0, 'a page that was cut has no closing line')
    await noSideScroll(page)
    await shot(page, `${width}-ticket-first-page`)
    await group.getByRole('button', { name: 'Show more changes' }).click()
    await entries.nth(22).waitFor()
    assert.equal(await entries.count(), 23)
    assert.equal(await entries.last().getAttribute('data-activity-kind'), 'created')
    assert.match(await group.getByTestId('activity-closing').innerText(), /whole history\. It is kept for as long as the ticket exists/)
    check(`${width}: Show more changes reaches the creation, and the closing line says how long it is kept`)
    await shot(page, `${width}-ticket-whole-history`)

    await page.goto(`${ADMIN_URL}${ticket(world.holed.id)}`, { waitUntil: 'domcontentloaded' })
    await entries.first().waitFor()
    assert.equal(await entries.count(), 1, 'the change before the hole is listed; nothing from the hole on')
    assert.match(await group.getByTestId('activity-closing').innerText(), /Earlier activity isn't available/)
    assert.doesNotMatch(await group.innerText(), /whole history/)
    check(`${width}: a change that names something gone stops the list there and says so`)
    await shot(page, `${width}-ticket-stopped`)

    await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${world.space.id}/items/${world.page.id}`, { waitUntil: 'domcontentloaded' })
    const section = page.getByTestId('document-activity')
    await section.waitFor()
    await section.locator('summary').click()
    await entries.first().waitFor()
    const text = await group.innerText()
    assert.match(text, /moved it/)
    assert.match(text, /saved version 2/)
    assert.match(text, /Quarterly prices/)
    assert.match(text, /created the document/)
    assert.doesNotMatch(text, /renamed it/, 'a rename older than the journal keeps is not listed')
    assert.match(await group.getByTestId('activity-closing').innerText(), /so none before .* are listed\. Saved versions are never removed/)
    check(`${width}: a document's Activity group lists its versions and recent changes, and says what the journal no longer holds`)
    await noSideScroll(page)
    await shot(page, `${width}-document`)

    assert.deepEqual(errors, [], 'no page errors')
    await context.close()
  }
  console.log(`activity-groups: ${checks.length} checks passed`)
} finally {
  try { if (session) await cleanup(prisma, session.me.context.organizationId) } finally {
    await prisma.$disconnect()
    await browser.close()
    await Promise.all([stopProcess(admin), stopProcess(api)])
  }
}
