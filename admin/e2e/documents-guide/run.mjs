// Screenshots for the public Documents guide and article (skills/product-docs/SKILL.md §5).
// The real admin, served by this worktree's Vite dev server, over the invented
// Larkspur Coffee documents in ./fixtures.mjs. PNGs land in DOCUMENTS_GUIDE_SHOTS
// (outside the checkout); the published WebP copies are cut from them by hand.
//
// Run: NAV_E2E_ADMIN_PORT=… DOCUMENTS_GUIDE_SHOTS=… node admin/e2e/documents-guide/run.mjs [shot…]
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { agentId, installGuideFixtures, launchId, photosId, planBody, planId, projectId, spaceId, userId } from './fixtures.mjs'

const output = process.env.DOCUMENTS_GUIDE_SHOTS
if (!output) throw new Error('Set DOCUMENTS_GUIDE_SHOTS outside the checkout')
await mkdir(output, { recursive: true })

const folder = (view, ...rest) => `/knowledge-base/spaces/${spaceId}/items/${[launchId, ...rest].join('/')}?view=${view}`
const stamp = '2026-11-05T11:20:00.000Z'
const people = [
  { id: '00000000-0000-4000-8000-000000000971', displayName: 'Maya Lund', email: 'maya@larkspur.example' },
  { id: '00000000-0000-4000-8000-000000000972', displayName: 'Tom Okafor', email: 'tom@larkspur.example' },
]
const versions = [3, 2, 1].map((n) => ({ id: `00000000-0000-4000-8000-00000000098${n}`, pageId: planId, versionNumber: n,
  body: n === 3 ? planBody : n === 2 ? planBody.replace('| Staff tasting | Café leads | 27 Feb |\n', '').replace('Monday 2 March', 'Monday 9 March')
    : planBody.split('## Who does what')[0],
  bodyRef: null, attachmentId: null, sourceContentHash: null, authorType: n === 2 ? 'agent' : 'user',
  authorId: n === 2 ? agentId : userId,
  changeComment: ['', 'First draft', 'Supplier dates added', 'Agreed with the café leads'][n],
  createdAt: `2026-11-0${n + 2}T10:00:00.000Z`, sourceRef: `knowledge:${planId}`, visibilityReason: 'owner', policyChainTrace: [] }))
const extra = async (route, request, path, json) => {
  if (path === '/api/v1/identity/users') return json(people.map((person) => ({ ...person, status: 'active', roleIds: [] }))), true
  if (path === `/api/v1/knowledge/pages/${planId}/versions`) return json(versions), true
  if (path === `/api/v1/knowledge/pages/${planId}/shares`) return json([{ id: '00000000-0000-4000-8000-000000000990',
    pageId: planId, granteeUserId: people[0].id, grantedByUserId: userId, access: 'edit',
    createdAt: stamp, updatedAt: stamp }]), true
  return false
}

const settle = (page, ms = 1500) => page.waitForTimeout(ms)
const shots = {
  columns: { path: folder('columns'), act: async (page) => {
    await page.getByText('Launch plan', { exact: true }).first().waitFor()
  } },
  tree: { path: folder('tree', planId), act: async (page) => {
    await page.getByText('Who does what').first().waitFor()
  } },
  list: { path: folder('list'), act: async (page) => {
    await page.getByText('Menu costs', { exact: true }).first().waitFor()
  } },
  'new-menu': { path: folder('columns'), act: async (page) => {
    await page.getByRole('button', { name: 'New', exact: true }).click()
    await page.getByRole('menuitem').first().waitFor()
  } },
  'context-menu': { path: folder('columns'), act: async (page) => {
    await page.getByText('Launch plan', { exact: true }).first().click({ button: 'right' })
    await page.getByRole('menuitem').first().waitFor()
  } },
  share: { path: folder('columns'), act: async (page) => {
    await page.getByText('Launch plan', { exact: true }).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: /^Sharing/ }).click()
    await page.getByRole('dialog').waitFor()
  } },
  select: { path: folder('columns'), act: async (page) => {
    await page.getByRole('button', { name: 'Select documents', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    await dialog.getByRole('checkbox', { name: 'Launch plan', exact: true }).check()
    await dialog.getByRole('checkbox', { name: 'Menu costs', exact: true }).check()
  } },
  history: { path: folder('tree', planId), act: async (page) => {
    await page.getByText('Who does what').first().waitFor()
    await page.getByText('Launch plan', { exact: true }).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Version history' }).click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('dialog').getByText('v2', { exact: true }).click()
  } },
  archive: { path: folder('tree', photosId), act: async (page) => {
    await page.getByText('counter.jpg').first().waitFor()
  } },
  phone: { width: 390, path: folder('columns'), act: async (page) => {
    await page.getByText('Launch plan', { exact: true }).first().waitFor()
  } },
  'phone-document': { width: 390, path: folder('columns', planId), act: async (page) => {
    await page.getByText('Who does what').first().waitFor()
  } },
  project: { project: true, path: `/projects/${projectId}/docs/spaces/${spaceId}/items/${launchId}?view=tree`, act: async (page) => {
    await page.getByText('Menu costs').first().waitFor()
  } },
  root: { path: '/knowledge-base?view=columns', act: async (page) => {
    await page.getByText('My Documents').first().waitFor()
  } },
  'new-space': { path: '/knowledge-base?view=columns', act: async (page) => {
    await page.getByText('My Documents').first().waitFor()
    await page.getByRole('button', { name: 'New', exact: true }).click()
    await page.getByRole('menuitem', { name: /Space/ }).click()
    await page.getByRole('dialog').waitFor()
  } },
  // The spreadsheet grid comes from the spreadsheet-shell fixture's demo workbook.
  spreadsheet: { raw: '/e2e/spreadsheet-shell/index.html?open=1', act: async (page) => {
    await page.locator('.ic-worksheet-sheet-canvas').waitFor()
  } },
  'spreadsheet-phone': { width: 390, raw: '/e2e/spreadsheet-shell/index.html?open=1', act: async (page) => {
    await page.locator('.ic-worksheet-sheet-canvas').waitFor()
  } },
  trigger: { project: true, path: `/projects/${projectId}/docs/spaces/${spaceId}/items/${launchId}?view=columns`, act: async (page) => {
    await page.getByText('Launch plan', { exact: true }).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: /Tell an agent/ }).click()
    await page.getByRole('dialog').waitFor()
  } },
}

const wanted = process.argv.slice(2)
const browser = await launchBrowser()
try {
  for (const [name, shot] of Object.entries(shots)) {
    if (wanted.length && !wanted.includes(name)) continue
    const width = shot.width ?? 1280
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 800 },
      deviceScaleFactor: 2, hasTouch: width === 390 })
    if (!shot.raw) await installGuideFixtures(context, { project: shot.project, extra })
    const page = await context.newPage()
    page.setDefaultTimeout(60_000)
    page.on('pageerror', (error) => console.error(name, 'page error:', error.message))
    try {
      await page.goto(`${ADMIN_URL}${shot.raw ?? shot.path}`, { waitUntil: 'commit' })
      await shot.act(page)
      // The fixture has no live server, so the lane's "paused" note is an artefact of the stub.
      await page.addStyleTag({ content: '[data-testid="collab-presence-paused"]{display:none!important}' })
      await settle(page)
      await page.screenshot({ animations: 'disabled', path: resolve(output, `${name}.png`) })
      console.log('captured', name)
    } catch (error) {
      await page.screenshot({ path: resolve(output, `${name}-failed.png`) }).catch(() => undefined)
      console.error(name, 'failed:', error.message.split('\n')[0])
    }
    await context.close()
  }
} finally {
  await browser.close()
}
