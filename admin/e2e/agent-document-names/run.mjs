import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PrismaClient } from '@prisma/client'

// Imports resolve from the checkout so the same harness can run against the
// actual base and final provider implementation. Only the HTTP boundary is a fixture.
const repoRoot = process.env.AGENT_DOCUMENT_NAMES_REPO_ROOT ?? fileURLToPath(new URL('../../../', import.meta.url))
const fromRoot = path => import(pathToFileURL(resolve(repoRoot, path)).href)
const { createNativeKnowledgeProvider } = await fromRoot('packages/knowledge/src/native-provider.ts')
const { installDocumentFixtures, agentId, agentSpaceId, agentPageId } = await fromRoot('admin/e2e/document-reader/fixtures.mjs')
const { ADMIN_URL } = await fromRoot('admin/e2e/navigation/lib/config.mjs')
const { startAdmin, stopProcess } = await fromRoot('admin/e2e/navigation/lib/servers.mjs')
const { launchBrowser } = await fromRoot('admin/e2e/navigation/lib/browser.mjs')
const output = process.env.AGENT_DOCUMENT_NAMES_EVIDENCE_DIR
if (!output || !process.env.DATABASE_URL) throw new Error('Set DATABASE_URL and an evidence directory outside the checkout')
const before = process.env.AGENT_DOCUMENT_NAMES_BASELINE === '1'
const revision = before ? 'before' : 'after'
const expected = before ? 'sales agent' : 'The Sales Guy'
const prisma = new PrismaClient()
let organizationId
let server
let browser
try {
  const organization = await prisma.organization.create({ data: { name: `Agent home browser ${randomUUID()}` } })
  organizationId = organization.id
  const project = await prisma.project.create({ data: { name: 'Sales', organizationId } })
  await prisma.agent.create({ data: { id: agentId, name: 'sales agent', organizationId } })
  await prisma.knowledgeSpace.create({ data: { id: agentSpaceId, name: 'sales agent — Documents',
    organizationId, projectId: project.id, ownerAgentId: agentId, createdBy: agentId,
    visibility: 'private', metadata: { agentDocs: true } } })
  await prisma.agent.update({ where: { id: agentId }, data: { name: 'The Sales Guy' } })
  const provider = createNativeKnowledgeProvider(prisma)
  const home = await provider.getSpace(organizationId, agentSpaceId)
  assert.equal(home.name, `${expected} — Documents`)
  await mkdir(output, { recursive: true })
  server = await startAdmin({ reuseExisting: false })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 1024 })
    const fixture = await installDocumentFixtures(context)
    const rootHome = { ...fixture.documentFixture.visibleSpace, ...home, spaceId: home.id,
      canRead: true, canWrite: true, canManageAccess: true, projectName: 'Sales' }
    await context.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname
      const json = data => route.fulfill({ json: { data } })
      if (path === '/api/knowledge-base/root') return json({
        myDocuments: fixture.documentFixture.visibleSpace, projects: [], shared: [],
        agentHomes: [rootHome], agentHomesTruncated: false, sharedTruncated: false, sharedWithMeCount: 0,
      })
      if (path === `/api/knowledge-base/spaces/${agentSpaceId}`) return json(rootHome)
      if (path === `/api/agents/${agentId}/docs`) return json({ space: { id: home.id, name: home.name, canRead: true } })
      return route.fallback()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const capture = async state => {
      await page.waitForTimeout(400)
      await page.screenshot({ path: resolve(output, `${revision}-${width}-${state}.png`), fullPage: true, animations: 'disabled' })
      console.log(`Captured ${revision} ${width} ${state}`)
    }
    await page.goto(`${ADMIN_URL}/knowledge-base/agents`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    await page.getByRole('option', { name: new RegExp(expected) }).waitFor()
    await capture('directory')
    await page.getByRole('option', { name: new RegExp(expected) }).dblclick()
    await page.getByText('Agent notes', { exact: true }).first().waitFor()
    await capture('home')
    await page.goto(`${ADMIN_URL}/knowledge-base/agents/${agentId}?view=tree`, { waitUntil: 'domcontentloaded' })
    await page.getByText(expected, { exact: true }).first().waitFor()
    await capture('tree')
    await page.goto(`${ADMIN_URL}/knowledge-base/agents/${agentId}/items/${agentPageId}`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Agent notes', { exact: true }).first().waitFor()
    await page.getByText('Laundry options', { exact: true }).first().waitFor()
    await capture('document')
    assert.deepEqual(errors, [])
    await context.close()
  }
} finally {
  await browser?.close()
  if (server) await stopProcess(server)
  if (organizationId) await prisma.organization.delete({ where: { id: organizationId } })
  await prisma.$disconnect()
}
