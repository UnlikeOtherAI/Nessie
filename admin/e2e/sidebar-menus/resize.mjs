// Real menus and Finder rows over the existing HTTP fixture, with names long
// enough to exercise narrowing and widening without remounting the labels.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from './fixtures.mjs'
import { labelDirectory } from './paths.mjs'

const baseline = process.env.SIDEBAR_RESIZE_BASELINE === '1'
const output = labelDirectory(process.env.SIDEBAR_MENUS_LABEL || 'resize')
const only = process.env.SIDEBAR_RESIZE_ONLY?.split(',')
const names = new Map([
  ['Handbook', 'Company policies and handbook'],
  ['Contracts', 'Supplier contracts and agreements'],
  ['2026', 'Signed agreements for 2026'],
  ['Supplier agreement', 'Supplier_contract_2026_final.pdf'],
  ['Specs', 'Technical specifications and plans'],
  ['API spec', 'API_specification_2026_final.pdf'],
  ['Delivery', 'Delivery planning and operations'],
  ['Announcements', 'Announcements for the delivery team'],
])
const rename = (value) => {
  if (typeof value === 'string') return names.get(value) ?? value
  if (Array.isArray(value)) return value.map(rename)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rename(entry)]))
  }
  return value
}

const spacePath = `/knowledge-base/spaces/${ids.myDocuments}`
const states = [
  { name: 'documents-spaces', path: '/knowledge-base?view=tree', middle: true, tree: true },
  { name: 'documents-nested', path: `${spacePath}?view=tree&pageId=${ids.supplier}`, middle: true, tree: true },
  {
    name: 'project-documents',
    path: `/projects/${ids.delivery}/docs?view=tree&pageId=${ids.apiSpec}`,
    middle: true,
  },
  { name: 'channels', path: `/channels/${ids.announcements}` },
  { name: 'projects', path: '/projects/directory' },
  { name: 'clients', path: '/comms/inbox?view=mine' },
  { name: 'admin', path: '/admin/people' },
  { name: 'settings', path: '/settings/profile' },
  { name: 'documents-list', path: `${spacePath}?view=list`, finder: true },
  { name: 'documents-columns', path: `${spacePath}?view=columns`, finder: true },
]

const settle = (page) => page.evaluate(() => new Promise((done) => {
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))
}))

const readLabels = (scope) => scope.locator('[data-filename-label]:visible, .group-dm-sidebar-label:visible, '
  + '[data-menu-part="label"] > .truncate:visible').evaluateAll((elements) => elements.map((element) => {
  const extension = element.querySelector('[data-filename-extension]')
  const box = element.getBoundingClientRect()
  const suffix = extension?.getBoundingClientRect()
  return {
    full: element.getAttribute('aria-label') ?? element.getAttribute('title') ?? element.textContent,
    text: element.textContent,
    width: Math.round(box.width * 100) / 100,
    extensionVisible: !suffix || (suffix.width > 0 && suffix.right <= box.right + 1 && suffix.left >= box.left - 1),
  }
}))

const dragTo = async (page, separator, width) => {
  const box = await separator.boundingBox()
  const column = await separator.locator('..').boundingBox()
  assert.ok(box && column, 'the sidebar resize handle is visible')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  if (!baseline) {
    const pill = await separator.locator('.column-resize-handle').elementHandle()
    assert.ok(pill, 'the shared resize pill exists')
    await page.waitForFunction(element => getComputedStyle(element).opacity === '1', pill)
  }
  await page.mouse.down()
  await page.mouse.move(column.x + width, box.y + box.height / 2, { steps: 12 })
  await settle(page)
  await page.mouse.up()
  await page.mouse.move(0, 0)
  await settle(page)
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const results = []
let activePage
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'), 'the admin uses source hot reload')
  for (const device of ['desktop', 'phone']) {
    for (const state of states.filter((item) => (!only || only.includes(item.name))
      && (device === 'desktop' || item.finder))) {
      const fixture = createSidebarMenuFixtures()
      const context = await browser.newContext({
        deviceScaleFactor: 1, hasTouch: device === 'phone', locale: 'en-GB',
        viewport: { height: 900, width: device === 'desktop' ? 1280 : 390 },
      })
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'sidebar-menus-fixture')
      })
      await context.route('**/api/**', (route) => fixture.respond({
        request: () => route.request(),
        fulfill: (options) => route.fulfill({ ...options,
          ...(options.json ? { json: rename(options.json) } : {}),
        }),
      }))
      const page = await context.newPage()
      activePage = page
      const errors = []
      page.on('pageerror', (error) => { errors.push(String(error)); console.error(String(error)) })
      await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
      page.setDefaultTimeout(30_000)
      page.setDefaultNavigationTimeout(180_000)
      await page.goto(`${ADMIN_URL}${state.path}`, { waitUntil: 'domcontentloaded' })
      const scope = state.finder
        ? page.locator('body')
        : state.tree ? page.locator('.knowledge-sidebar-tree-panel').locator('..')
          : page.locator('.resizable-sidebar').first()
      await scope.waitFor()
      if (state.middle || state.finder) await scope.locator('[data-filename-label]').first().waitFor()
      else await scope.locator('[data-menu-part="label"]').first().waitFor()
      // The HTTP boundary can answer several reads before the final rows arrive.
      await page.waitForTimeout(500)
      const separator = scope.getByRole('separator', { name: state.tree ? 'Resize column' : 'Resize sidebar' })
      const resize = async (narrow) => {
        if (!state.finder && device === 'desktop') await dragTo(page, separator, narrow ? (state.tree ? 240 : 200) : 448)
        else {
          await page.setViewportSize({ height: 900,
            width: narrow ? (device === 'phone' ? 320 : 900) : (device === 'phone' ? 390 : 1280),
          })
          await settle(page)
        }
      }
      const directory = resolve(output, device)
      await mkdir(directory, { recursive: true })
      await resize(false)
      const wide = await readLabels(scope)
      assert.ok(wide.length, `${state.name}: labels rendered`)
      await page.screenshot({ path: resolve(directory, `${state.name}-1-wide.png`) })
      await resize(true)
      const narrow = await readLabels(scope)
      assert.ok(narrow.every(label => label.extensionVisible), `${state.name}: extensions remain visible when narrowed`)
      await page.screenshot({ path: resolve(directory, `${state.name}-2-narrow.png`) })
      await resize(false)
      const restored = await readLabels(scope)
      await page.screenshot({ path: resolve(directory, `${state.name}-3-restored.png`) })
      const recovered = JSON.stringify(restored) === JSON.stringify(wide)
      if (!baseline || !state.middle) assert.deepEqual(restored, wide, `${state.name}: widening restores every label`)
      if (state.middle) {
        assert.ok(narrow.some((label, index) => label.width < wide[index]?.width),
          `${state.name}: narrowing reduces a filename cell`)
      }
      if (!baseline) {
        await resize(true)
        await resize(false)
        assert.deepEqual(await readLabels(scope), wide, `${state.name}: a second resize also recovers`)
      }
      assert.deepEqual(errors, [], `${state.name}: browser errors`)
      results.push({ device, state: state.name, recovered, wide, narrow, restored })
      console.log(`${device} ${state.name}: ${recovered ? 'recovered' : 'stuck after widening'}`)
      await context.close()
    }
  }
  assert.ok(results.length, 'at least one resize journey ran')
  if (baseline) assert.ok(results.some((result) => !result.recovered), 'the base revision reproduces the bug')
  await writeFile(resolve(output, 'resize.json'), `${JSON.stringify(results, null, 2)}\n`)
} catch (error) {
  await mkdir(output, { recursive: true })
  await activePage?.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
