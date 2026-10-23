import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const phase = process.env.MODEL_NAV_PHASE ?? 'after'
const width = Number(process.env.MODEL_NAV_SCROLL_WIDTH ?? '390')
const directory = process.env.MODEL_NAV_EVIDENCE_DIR
assert.ok(directory && isAbsolute(directory))
const inside = relative(REPO_ROOT, resolve(directory))
assert.ok(isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`))
process.env.NESSIE_AGENT_SETUP_E2E_FIXTURE = '1'
process.env.NESSIE_AGENT_STORE_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
    locale: 'en-GB', reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  const trace = []
  const sample = async label => {
    const state = await page.evaluate(() => {
      const store = document.querySelector('[data-testid="agent-store-page"]')
      const scroll = store?.querySelector('.overflow-y-auto')
      if (scroll && !scroll.dataset.probeIdentity) scroll.dataset.probeIdentity = crypto.randomUUID()
      return { scrollTop: scroll?.scrollTop ?? null, identity: scroll?.dataset.probeIdentity ?? null,
        path: window.__agentStoreRouter.state.location.pathname,
        search: window.__agentStoreRouter.state.location.search,
        forms: document.querySelectorAll('[data-testid="install-listing-form"]').length }
    })
    trace.push({ label, ...state })
    console.log(label, JSON.stringify(state))
  }
  await page.goto(`${ADMIN_URL}/e2e/agent-store/index.html?navigation=1&unlinked=1&retained=${width === 390 ? '1' : 'split'}`)
  await page.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
  const form = page.getByTestId('install-listing-form')
  await form.getByLabel('Name').fill('Retained install draft')
  await sample('before-accounts')
  await form.getByRole('link', { name: 'Connected accounts', exact: true }).press('Enter')
  await page.getByText('No personal subscriptions linked', { exact: true }).waitFor()
  await sample('at-accounts')
  await page.evaluate(() => window.__fixtureHistoryBack())
  await page.getByTestId('agent-store-page').waitFor()
  await page.waitForFunction(() => !document.querySelector('[data-phone-navigation-phase]'))
  await sample('after-history-back')
  if (await form.count() === 0) {
    await page.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
  }
  await sample('before-cancel')
  await form.getByRole('button', { name: 'Cancel', exact: true }).click()
  await form.waitFor({ state: 'detached' })
  await sample('after-cancel')
  assert.ok(trace[0].identity, 'the actual catalogue scroller is mounted')
  assert.ok(trace.every(entry => entry.identity === trace[0].identity), 'the same scroller survives Accounts and Cancel')
  assert.ok(trace.every(entry => entry.scrollTop === trace[0].scrollTop), 'retention preserves catalogue scroll')
  assert.equal(trace[2].forms, 1, 'ordinary Back retains the original install form on both revisions')
  assert.equal(trace[4].forms, 0, 'Cancel closes that form')
  assert.deepEqual(errors, [])
  await mkdir(directory, { recursive: true })
  await writeFile(resolve(directory, `${phase}-${width}-retained-scroll.json`), JSON.stringify({ phase, trace, errors }, null, 2))
} catch (error) {
  for (const page of browser?.contexts().flatMap(context => context.pages()) ?? []) {
    console.error(await page.locator('body').innerText().catch(() => 'Page unavailable'))
  }
  throw error
} finally {
  await browser?.close()
  await stopProcess(server)
}
