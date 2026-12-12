import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createManagedFixtures, extra, ids } from './fixtures.mjs'

const artifacts = resolve(REPO_ROOT, 'tmp', 'linear-managed-ui')
const sourcePath = `/projects/${ids.project}/settings?section=sources&source=${ids.source}`
const boardPath = `/projects/${ids.project}/board?board=${ids.board}&view=cards`
const shot = (page, name) => page.screenshot({ path: resolve(artifacts, `${name}.png`), fullPage: true })
const open = async (browser, width, fixtures) => {
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 954 }, locale: 'en-GB' })
  await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'linear-managed-fixture'))
  await context.route('**/api/**', fixtures.respond)
  const page = await context.newPage()
  page.setDefaultTimeout(30_000); page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  return { context, page, errors }
}
const noOverflow = async page => assert.equal(await page.evaluate(() =>
  document.documentElement.scrollWidth > innerWidth), false, 'page fits its viewport')
const settle = page => page.waitForFunction(() => document.getAnimations()
  .every(animation => animation.playState !== 'running'))

const admin = await startAdmin({ reuseExisting: false })
assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'), 'own source server is healthy')
const browser = await launchBrowser()
try {
  await mkdir(artifacts, { recursive: true })
  for (const width of [1024, 390]) {
    const fixtures = createManagedFixtures()
    const { context, page, errors } = await open(browser, width, fixtures)
    try {
      await page.goto(`${ADMIN_URL}${sourcePath}`)
      // The first setup makes boards, so it is the one thing with a button; later changes save themselves.
      await page.getByRole('button', { name: 'Create Linear boards', exact: true }).waitFor()
      const save = page.getByRole('button', { name: 'Create Linear boards', exact: true })
      await page.getByLabel('Nessie project for Long development project name').selectOption(extra.dev)
      assert.equal(await page.getByText('Future planned work', { exact: true }).count(), 0)
      assert.equal(await page.getByText('Archived project', { exact: true }).count(), 0)
      assert.equal(await page.getByLabel('Category for Triage').count(), 0, 'managed states have no manual mapping')
      await page.getByRole('radio', { name: 'Selected Linear projects', exact: true }).click()
      await page.getByRole('checkbox', { name: 'Sales launch', exact: true }).uncheck()
      await noOverflow(page); await settle(page); await shot(page, `setup-${width}`)
      fixtures.rejectNextSave()
      await save.click()
      await page.getByRole('alert').filter({ hasText: 'That board contains native tickets.' }).waitFor()
      assert.equal(await page.getByText('Internal provider details must stay private.', { exact: true }).count(), 0)
      assert.equal(await page.getByLabel('Nessie project for Long development project name').inputValue(), extra.dev)
      await shot(page, `save-refused-${width}`)
      await save.click()
      await page.getByText('Saved', { exact: true }).waitFor()
      await save.waitFor({ state: 'detached' })
      const call = fixtures.calls.filter(call => call.path.endsWith('/linear-boards') && call.method === 'PUT').at(-1)
      assert.deepEqual(call.body.projectIds, ['active'])
      assert.deepEqual(call.body.projectRoutes.map(route => route.externalProjectId), ['active'])
      assert.equal(call.body.projectRoutes[0].projectId, extra.dev)
      assert.ok(!fixtures.calls.some(call => call.path.includes('/api-key')), 'saved connection is reused')
      assert.deepEqual(errors, [])
      assert.deepEqual(fixtures.unhandled, [])
    } finally { await context.close() }
  }
  {
    const fixtures = createManagedFixtures({ returning: true })
    const { context, page, errors } = await open(browser, 390, fixtures)
    try {
      await page.goto(`${ADMIN_URL}${sourcePath}`)
      await page.getByLabel('Board name for All').waitFor()
      assert.equal(await page.getByLabel('Nessie project for All').inputValue(), extra.dev)
      assert.equal(await page.getByLabel('Board name for All').inputValue(), 'Everything visible')
      assert.equal(await page.getByLabel('Board name for Long development project name').inputValue(), 'Product delivery')
      assert.equal(await page.getByLabel('Board name for Earlier completed release').isDisabled(), true)
      // A configured setup has no Save: what a change does is said first, and a typed name saves when left.
      assert.equal(await page.getByRole('button', { name: /^(Save|Create) Linear boards$/ }).count(), 0)
      await page.getByText('Each change applies at once', { exact: false }).waitFor()
      const puts = () => fixtures.calls.filter(call => call.path.endsWith('/linear-boards') && call.method === 'PUT')
      await page.getByLabel('Board name for All').fill('Everything we can see')
      await page.getByLabel('Board name for All').blur()
      await page.waitForFunction(() => document.body.innerText.includes('Saved'))
      assert.equal(puts().length, 1, 'one write for the renamed board')
      assert.equal(puts()[0].body.aggregate.name, 'Everything we can see')
      assert.equal(puts()[0].body.aggregate.boardId, extra.all, 'the stored board is renamed, never created again')
      await noOverflow(page); await shot(page, 'returning-390')
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
  for (const mode of ['owner', 'loading', 'unavailable']) {
    const fixtures = createManagedFixtures({ owner: mode !== 'owner', loading: mode === 'loading', unavailable: mode === 'unavailable' })
    const { context, page, errors } = await open(browser, 390, fixtures)
    try {
      await page.goto(`${ADMIN_URL}${sourcePath}`)
      if (mode === 'owner') {
        await page.getByText('Only the person who connected this Linear account can configure its boards.').waitFor()
        assert.equal(fixtures.calls.filter(call => call.path.endsWith('/linear-boards')).length, 0)
      } else if (mode === 'loading') {
        await page.getByRole('status', { name: 'Loading Linear projects…', exact: true }).waitFor()
        await shot(page, 'loading-390'); fixtures.release()
        await page.getByRole('button', { name: 'Create Linear boards', exact: true }).waitFor()
      } else {
        await page.getByText('Could not load Linear setup.', { exact: false }).waitFor()
        await shot(page, 'unavailable-390'); fixtures.recover()
        await page.getByRole('button', { name: 'Retry', exact: true }).click()
        await page.getByRole('button', { name: 'Create Linear boards', exact: true }).waitFor()
      }
      await noOverflow(page); assert.deepEqual(errors, [])
    } finally { fixtures.release(); await context.close() }
  }
  {
    const fixtures = createManagedFixtures()
    const { context, page, errors } = await open(browser, 390, fixtures)
    try {
      await page.goto(`${ADMIN_URL}${boardPath}&task=${extra.task}`)
      const picker = page.getByLabel('Column', { exact: true })
      await picker.waitFor()
      assert.equal(await picker.locator(`option[value="${extra.invalid}"]`).isDisabled(), true)
      assert.equal(await picker.locator(`option[value="${extra.history}"]`).isDisabled(), true)
      assert.equal(await picker.locator(`option[value="${extra.valid}"]`).isDisabled(), false)
      await picker.selectOption(extra.valid)
      assert.equal(await picker.inputValue(), extra.valid)
      assert.equal(await page.getByRole('button', { name: 'Cancel task', exact: true }).count(), 0)
      await noOverflow(page); await picker.scrollIntoViewIfNeeded(); await shot(page, 'move-picker-390')
      assert.deepEqual(errors, []); assert.deepEqual(fixtures.unhandled, [])
    } finally { await context.close() }
  }
  {
    const fixtures = createManagedFixtures()
    const { context, page, errors } = await open(browser, 1280, fixtures)
    try {
      await page.goto(`${ADMIN_URL}${boardPath}`)
      const handle = page.locator(`[data-kanban-card="${extra.task}"] [data-kanban-drag-handle]`)
      await handle.waitFor(); await settle(page)
      const from = await handle.boundingBox()
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
      await page.mouse.down()
      await page.mouse.move(from.x + from.width / 2 + 15, from.y + from.height / 2, { steps: 3 })
      await page.locator(`[data-kanban-column="${extra.invalid}"][data-kanban-invalid-target]`).waitFor()
      assert.equal(await page.locator(`[data-kanban-dropzone="${extra.invalid}"]`).count(), 0)
      await shot(page, 'invalid-drag-1280')
      const forbidden = await page.locator(`[data-kanban-column="${extra.invalid}"]`).boundingBox()
      await page.mouse.move(forbidden.x + forbidden.width / 2, forbidden.y + 90, { steps: 12 }); await page.mouse.up()
      assert.equal(fixtures.calls.filter(call => call.path.endsWith('/move')).length, 0)
      await handle.focus(); await page.keyboard.press('Space')
      await page.locator(`[data-kanban-column="${extra.invalid}"][data-kanban-invalid-target]`).waitFor()
      await page.keyboard.press('ArrowRight')
      await page.locator(`[data-kanban-dropzone="${extra.valid}"][data-drop-over]`).waitFor()
      await page.keyboard.press('ArrowRight'); await page.keyboard.press('Space')
      await page.waitForFunction(() => !document.querySelector('[data-kanban-invalid-target]'))
      await page.locator('[data-kanban-board-viewport][aria-busy="false"]').waitFor()
      const moves = fixtures.calls.filter(call => call.path.endsWith('/move'))
      assert.equal(moves.length, 1, 'keyboard performs one valid state move')
      assert.equal(moves[0].body.columnId, extra.valid, 'keyboard skips foreign and retired states')
      await page.goto(`${ADMIN_URL}/projects/${ids.project}/boards/${ids.board}/settings?tab=columns`)
      await page.getByText('Linear manages every workflow column, including new states, names and order. Moves use the exact Linear state.').waitFor()
      assert.equal(await page.getByRole('button', { name: /Add column/ }).count(), 0)
      await shot(page, 'automatic-columns-1280')
      assert.deepEqual(errors, []); assert.deepEqual(fixtures.unhandled, [])
    } finally { await context.close() }
  }
  console.log(`Managed Linear UI passed; screenshots: ${artifacts}`)
} finally { await browser.close(); await stopProcess(admin) }
