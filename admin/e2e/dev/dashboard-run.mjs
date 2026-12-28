import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { checkMonitorNavigationLoading } from './navigation-loading.mjs'
import { openLiveLoad } from './machines-nav.mjs'

const output = process.env.DASHBOARD_EVIDENCE_DIR ?? join(homedir(), '.nessie/testing/computers-dashboard/after')
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const errors = []
const manifest = []
const studio = '11111111-0000-4000-8000-000000000001'
const maxis = '11111111-0000-4000-8000-000000000002'
const expectFleet = async (page, accounts) => {
  const board = page.getByTestId('computers-dashboard')
  await page.waitForFunction(() => Boolean(document.querySelector('.monitor-inventory-error'))
    || document.querySelectorAll('.monitor-machine[data-state]').length === 5)
  assert.deepEqual(await board.getByRole('alert').allTextContents(), [], 'Every fleet monitor read should succeed')
  assert.equal(await board.locator('.monitor-machine[data-state="live"]').count(), 4)
  assert.equal(await board.locator('.monitor-machine[data-state="offline"]').count(), 1)
  assert.equal(await board.getByTestId('dashboard-account').count(), accounts, 'Shared accounts appear once')
}
const settleLayout = async (page, layout) => {
  await page.waitForFunction(value => document.querySelector('.computers-dashboard')?.dataset.layout === value, layout)
  await page.waitForFunction(() => {
    const selected = document.querySelector('.monitor-toolbar [aria-checked="true"]')?.getBoundingClientRect()
    const pill = document.querySelector('.monitor-toolbar .tabbar-indicator')?.getBoundingClientRect()
    return selected && pill && Math.abs(selected.x - pill.x) < 1 && Math.abs(selected.width - pill.width) < 1
  })
  const machines = await page.locator('.monitor-machine').count()
  assert.equal(await page.locator('.monitor-numerals').count(), layout === '1c' ? machines : 0)
  assert.equal(await page.locator('.monitor-compute-bar').count(), layout === '1b' ? machines * 2 : 0)
  if (layout === '1b' && await page.locator('.monitor-notice').count()) {
    const notice = await page.locator('.monitor-notice').first().boundingBox()
    const first = await page.locator('.monitor-machine').first().boundingBox()
    const column = await page.locator('.monitor-machines').boundingBox()
    assert(first.y >= notice.y + notice.height - 1, 'offline notices span above the computer columns')
    assert(Math.abs(first.x - column.x) < 1, 'the first computer keeps the first column')
  }
}
const capture = async (page, name) => {
  const file = `${name}.png`
  await page.screenshot({ path: join(output, file), fullPage: true, animations: 'disabled' })
  manifest.push(file)
}
const open = async (width, query = '') => {
  const page = await browser.newPage({ viewport: { width, height: width === 1920 ? 720 : 900 }, locale: 'en-GB' })
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?${query}`, { timeout: 90_000 })
  return page
}
try {
  assert((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'), 'Own Vite server is healthy')
  await checkMonitorNavigationLoading({ browser, url: ADMIN_URL, output })
  for (const width of [1280, 390, 1920]) {
    const page = await open(width, 'dashboard=full')
    await openLiveLoad(page)
    await page.getByTestId(`dashboard-computer-${studio}`).waitFor()
    await expectFleet(page, 6)
    const claude = page.getByTestId('dashboard-account').filter({ hasText: 'owner@example.test' }).filter({ hasText: 'Claude' })
    assert.equal(await claude.count(), 1)
    assert.match(await claude.innerText(), /Studio Mac · Maxis/)
    assert.equal(await page.locator('.monitor-ci').count(), 0, 'CI has its own page')
    for (const layout of ['1a', '1b', '1c']) {
      await page.getByTestId(`dashboard-layout-${layout}`).click()
      await settleLayout(page, layout)
      assert(await page.getByTestId(`dashboard-layout-${layout}`).getAttribute('aria-checked') === 'true')
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal page overflow')
      if (width > 390) {
        const machines = await page.locator('.monitor-machines').boundingBox()
        const accounts = await page.locator('.monitor-accounts').boundingBox()
        assert(accounts.x >= machines.x + machines.width - 1, 'Account quotas stay beside computers')
      }
      await capture(page, `fleet-${layout}-${width}`)
    }
    const before = await page.evaluate(() => window.devFixture.monitorReads)
    await page.evaluate(() => { document.querySelector('main').setAttribute('inert', '') })
    await page.waitForTimeout(5500)
    assert.equal(await page.evaluate(() => window.devFixture.monitorReads), before, 'Covered board stops renewals')
    await page.evaluate(() => { document.querySelector('main').removeAttribute('inert') })
    await page.waitForFunction(value => window.devFixture.monitorReads > value, before, { timeout: 7000 })
    await page.getByTestId(`dashboard-computer-${maxis}`).getByRole('button').first().click()
    await page.getByRole('heading', { name: 'Top processes', exact: true }).waitFor()
    assert.equal(await page.locator('.monitor-machine').count(), 1, 'Computer detail owns only that computer')
    assert.match(await page.locator('main').innerText(), /vmmemWSL/)
    assert.match(await page.locator('main').innerText(), /12\.8/)
    await capture(page, `computer-${width}`)
    await page.close()
  }
  for (const width of [1280, 390]) {
    const providers = await open(width, 'dashboard=providers&page=dashboard')
    await expectFleet(providers, 10)
    for (const name of ['Cursor', 'Antigravity', 'OpenCode Go', 'Grok Build', 'Grok website']) {
      assert.equal(await providers.getByTestId('dashboard-account').getByRole('heading', { name, exact: true }).count(), 1)
    }
    const cursor = providers.getByTestId('dashboard-account').filter({ has: providers.getByRole('heading', { name: 'Cursor', exact: true }) })
    assert.match(await cursor.innerText(), /Studio Mac · Maxis/)
    assert.match(await cursor.innerText(), /Cursor models/)
    assert.match(await cursor.innerText(), /Other models/)
    for (const layout of ['1a', '1b', '1c']) {
      await providers.getByTestId(`dashboard-layout-${layout}`).click()
      await settleLayout(providers, layout)
      assert(await providers.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await capture(providers, `providers-${layout}-${width}`)
    }
    await providers.close()
    const partial = await open(width, 'dashboard=providers&page=dashboard&accounts=incomplete&providerFailure=cursor')
    await partial.getByText('Some account readings could not be shown.', { exact: false }).waitFor()
    const failedCursor = partial.getByTestId('dashboard-account').filter({ has: partial.getByRole('heading', { name: 'Cursor', exact: true }) })
    assert(!await failedCursor.innerText().then(text => text.includes('35% left')))
    assert(!await failedCursor.innerText().then(text => text.includes('owner@example.test')))
    assert.equal(await failedCursor.locator('.monitor-quota-reset').count(), 0)
    await capture(partial, `providers-incomplete-${width}`)
    await partial.close()
    for (const [name, query] of [
      ['first', 'state=first'], ['stale', 'page=computer&readings=stale'],
      ['unavailable', 'page=computer&readings=none'], ['private', 'page=computer&accounts=readonly'],
      ['signed-out', 'page=computer&accounts=missing'],
      ['offline', 'page=computer&computer=11111111-0000-4000-8000-000000000003'],
    ]) {
      const page = await open(width, query)
      // A reader with no computer gets the way to Admin › Computers, never an empty monitor.
      const setUp = page.getByRole('button', { name: 'Set up in Admin › Computers', exact: true })
      if (name === 'first') {
        await page.getByTestId('dev-machines').waitFor()
        if (width === 1280) await setUp.waitFor()
        await capture(page, `first-root-${width}`)
        await page.getByTestId('dev-machines').click()
        await page.getByTestId('dev-setup-doorway').waitFor()
        assert.equal(await page.getByText('Live load', { exact: true }).count(), 0, 'no monitor to switch to')
        await setUp.waitFor()
        assert.equal(await page.getByTestId('computers-dashboard').count(), 0)
        assert.equal(await page.locator('.monitor-toolbar').count(), 0)
      } else {
        await page.getByTestId('computers-dashboard').waitFor()
        await page.waitForFunction(() => !document.querySelector('.monitor-machine[data-state="connecting"]'))
      }
      if (name === 'private') assert.equal(await page.getByTestId('dashboard-account').count(), 0)
      if (name === 'stale') assert.equal(await page.locator('.monitor-account[data-stale="true"]').count(), 0,
        'fresh quota readings do not inherit stale CPU status')
      if (name === 'offline') assert(!await page.locator('main').innerText().then(text => text.includes('Reading account quotas…')))
      assert(!await page.locator('main').innerText().then(text => text.includes('Reset in Reset due')))
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await capture(page, `${name}-${width}`)
      if (name === 'first') {
        await setUp.click()
        await page.waitForFunction(() => document.querySelector('main')?.dataset.fixturePath === '/admin/computers')
        // The doorway opens the Computers home, whose first-time guide has the steps; it opens no dialog of its own.
        assert.equal(await page.locator('main').getAttribute('data-fixture-search'), '')
      }
      await page.close()
    }
    const page = await open(width, 'page=dashboard')
    await page.getByTestId('dashboard-account').first().waitFor()
    await page.evaluate(() => { window.devFixture.monitorError = 403 })
    await page.waitForFunction(() => !document.querySelector('[data-testid="dashboard-account"]'), null, { timeout: 8000 })
    assert(!await page.locator('main').innerText().then(text => text.includes('owner@example.test')), 'Access denial retires private readings')
    assert.equal(await page.locator('main [data-computer-presence="offline"]').count(), 0, 'access errors do not imply a powered-off computer')
    assert.equal(await page.getByRole('button', { name: 'Try again', exact: true }).count(), 1)
    await capture(page, `denied-${width}`)
    await page.evaluate(() => { window.devFixture.monitorError = 0 })
    await page.getByRole('button', { name: 'Try again', exact: true }).first().click()
    await page.getByTestId('dashboard-account').first().waitFor()
    await page.getByTestId('dashboard-layout-1c').click()
    await settleLayout(page, '1c')
    await page.reload()
    await page.getByTestId('computers-dashboard').waitFor()
    assert.equal(await page.getByTestId('computers-dashboard').getAttribute('data-layout'), '1c', 'Layout survives reload')
    await page.close()
    const root = await open(width)
    await root.getByTestId('dev-machines').waitFor()
    // The home is the Work list on either width; the monitor is only ever Machines › Live load.
    assert.equal(await root.evaluate(() => window.devFixture.monitorReads), 0,
      'Neither the phone menu nor the Work home is a hidden monitor')
    await capture(root, `root-${width}`)
    await root.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(`Computer dashboard journeys passed; ${manifest.length} screenshots: ${output}`)
} catch (error) {
  console.error(admin.output().slice(-6000))
  console.error(errors)
  throw error
} finally { await browser.close(); await stopProcess(admin) }
