import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startMonitorDemandServer } from './monitor-demand-server.mjs'
import { openMachine } from './machines-nav.mjs'
import { clickTab } from '../navigation/lib/page.mjs'

const waitUntil = async (ready, label, timeout = 30_000) => {
  const end = Date.now() + timeout
  while (!ready() && Date.now() < end) await new Promise(done => setTimeout(done, 100))
  assert.ok(ready(), label)
}
const server = await startMonitorDemandServer()
let admin
let browser
try {
  admin = await startAdmin({ reuseExisting: false })
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()
  // Load the real phone navigation entry before warming. It requests inventory,
  // never telemetry, and lets Vite finish initial dependency discovery.
  const idlePage = await browser.newPage({ viewport: { width: 390, height: 900 } })
  await idlePage.goto(`${ADMIN_URL}/e2e/dev/index.html?liveMonitor=1`, { timeout: 90_000 })
  await idlePage.getByTestId('dev-machines').waitFor()
  await waitUntil(() => server.stats.inventoryReads > 0, 'the phone navigation entry reads the inventory')
  // Warm the real local ring before any viewer requests it. The only traffic is liveness.
  while (Date.now() - server.startedAt < 63_000) {
    console.log('Sampling locally; no statistics requested or uploaded')
    await new Promise(done => setTimeout(done, Math.min(10_000, 63_000 - (Date.now() - server.startedAt))))
  }
  assert.equal(server.stats.uploads.length, 0, 'idle executors send no statistics')
  assert.equal(server.stats.reads, 0, 'the phone navigation entry does not request telemetry')
  assert.ok(server.stats.ready, 'the signed daemon doorbell connected')
  await idlePage.close()
  const output = resolve(homedir(), '.nessie/testing/monitor-demand')
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ locale: 'en-GB', hasTouch: width === 390,
      viewport: { width, height: 900 } })
    const page = await context.newPage()
    const errors = []
    const navigation = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigation.push({ at: Date.now(), url: frame.url() }) })
    const press = locator => width === 390 ? locator.tap() : locator.click()
    await page.goto(`${ADMIN_URL}/e2e/dev/index.html?liveMonitor=1`, { timeout: 90_000 })
    await openMachine(page, 'Maxis monitor verification', press)
    await page.locator('main').getByRole('heading', { name: 'Top processes' }).waitFor({ timeout: 45_000 })
    // The table's heading is drawn while it loads; the readings are what opening the computer asks for.
    await waitUntil(() => server.stats.uploads.length > 0, 'opening the computer requests readings', 45_000)
    const first = server.stats.uploads[0].snapshot
    assert.ok(first.history.length >= 8, 'the first upload already has measured history')
    assert.ok(Date.parse(first.history.at(-1).at) - Date.parse(first.history[0].at) >= 40_000)
    assert.ok(first.memoryTotalBytes > 0)
    await page.locator('main .monitor-machine[data-state="live"]').waitFor({ timeout: 45_000 })
    assert.equal(await page.locator('.monitor-computer-link').getAttribute('title'), first.processor)
    await press(page.getByTestId('dashboard-layout-1c'))
    await page.waitForFunction(() => document.querySelector('.computers-dashboard')?.dataset.layout === '1c')
    const curve = page.getByRole('img', { name: 'CPU and GPU usage over 60 seconds' }).locator('path').last()
    assert.match(await curve.getAttribute('d'), /L/, 'the CPU chart draws the measured history')
    await page.screenshot({ path: resolve(output, `live-${width}.png`), fullPage: true, animations: 'disabled' })
    const table = page.getByRole('table', { name: 'Top processes' })
    assert(!await table.innerText().then(text => /#\d+\b/u.test(text)), 'Windows counter instances are not process names')
    if (width === 1280) {
      // Drive the document visibility event consumed by the actual query hook.
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await new Promise(done => setTimeout(done, 1_000))
      const reads = server.stats.reads
      await waitUntil(() => !server.monitor.watching(), 'hiding the monitor expires its upload request', 20_000)
      assert.equal(server.stats.reads, reads, 'a hidden tab does not renew demand')
      const uploads = server.stats.uploads.length
      await new Promise(done => setTimeout(done, 5_500))
      assert.equal(server.stats.uploads.length, uploads, JSON.stringify({ reason: 'statistics stop after expiry',
        navigation, errors: server.stats.errors, reads: server.stats.reads,
        uploads: server.stats.uploads.map(value => value.at) }))
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await waitUntil(() => server.stats.uploads.length > uploads, 'returning to the monitor resumes fresh readings')
      await page.locator('main').evaluate(element => element.setAttribute('inert', ''))
      await new Promise(done => setTimeout(done, 1_000))
      const coveredReads = server.stats.reads
      await waitUntil(() => !server.monitor.watching(), 'a covered retained screen expires its request', 20_000)
      assert.equal(server.stats.reads, coveredReads)
      await page.locator('main').evaluate(element => element.removeAttribute('inert'))
      await waitUntil(() => server.monitor.watching(), 'uncovering the same screen renews demand')
    }
    assert.equal(await page.locator('main').getAttribute('data-fixture-path'), `/dev/computers/${server.executorId}`,
      JSON.stringify({ reason: 'the same computer stays open throughout visibility recovery', navigation }))
    // The phone's Back leads to Machines; beside the pinned menu, Machines is the menu's row.
    try {
      await press(width === 390 ? page.locator('main').getByRole('button', { name: /Back/ }).first()
        : page.getByTestId('dev-machines'))
    }
    catch (error) {
      console.error(JSON.stringify({ navigation, buttons: await page.locator('main button').evaluateAll(buttons =>
        buttons.map(button => ({ name: button.getAttribute('aria-label'), text: button.textContent }))),
      mainInert: await page.locator('main').evaluate(element => element.inert) }))
      throw error
    }
    // A computer sits under Machines; its fleet monitor is the Live load tab there.
    await page.waitForFunction(() => document.querySelector('main')?.getAttribute('data-fixture-path') === '/dev/machines')
    if (width === 1280) {
      await clickTab(page, 'What to show about the machines', 'Live load')
      await page.getByTestId(`dashboard-computer-${server.executorId}`).waitFor()
      await waitUntil(() => server.monitor.watching(), 'the visible fleet keeps its monitor active')
    }
    assert.deepEqual(errors, [])
    await context.close()
    await waitUntil(() => !server.monitor.watching(), 'leaving all monitors expires the bounded lease', 20_000)
  }
  assert.deepEqual(server.stats.errors, [])
  console.log(JSON.stringify({ result: 'passed', firstHistoryPoints: server.stats.uploads[0].snapshot.history.length,
    uploads: server.stats.uploads.length, monitorReads: server.stats.reads, snapshots: output }))
} finally {
  await browser?.close()
  if (admin) await stopProcess(admin)
  await server.stop()
}
