import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const shots = process.env.NESSIE_TASK_DIALOG_ARTIFACTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/ticket-document-links')
const before = process.argv.includes('--before')
await mkdir(shots, { recursive: true })
await assertFreshServersAvailable()
const server = await startAdmin()
const browser = await launchBrowser()
const errors = []
let activePage
try {
  const viewports = { desktop: { width: 1280, height: 900 }, mobile: { width: 390, height: 844 } }
  for (const [device, viewport] of Object.entries(viewports)) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' })
    await context.route('**/api/**', (route) => route.fulfill({ status: 401, contentType: 'application/json',
      body: '{"error":{"message":"signed out"}}' }))
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    page.on('pageerror', (error) => { errors.push(error.message); console.error(error.stack) })
    const open = async (query = '') => {
      await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=editable&${query}`)
      try {
        await page.getByTestId('task-documents').getByText('Profiling notes', { exact: true }).waitFor()
      } catch (error) {
        await page.screenshot({ path: resolve(shots, 'failure-' + device + '.png') })
        console.error(await page.locator('body').innerText())
        console.error(server.output().slice(-3000))
        throw error
      }
    }
    const docs = page.getByTestId('task-documents')
    const capture = async (state) => {
      await docs.scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(shots, `${before ? 'before' : 'after'}-${device}-${state}.png`) })
    }
    const select = async (root, title) => {
      await docs.getByRole('button', { name: 'Link document or folder', exact: true }).click()
      const picker = page.getByTestId('task-document-link-picker')
      await picker.getByRole('combobox').first().selectOption({ label: root })
      await picker.getByRole('combobox').nth(1).selectOption({ label: title })
      return picker
    }
    await open()
    await capture('documents')
    if (before) { await context.close(); continue }

    let picker = await select('Team knowledge', 'Team handbook')
    await capture('picker')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    await docs.getByRole('button', { name: 'Team handbook Linked', exact: true }).waitFor()
    picker = await select('Team knowledge', 'Release notes')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    await docs.getByRole('button', { name: 'Release notes Linked', exact: true }).waitFor()
    await capture('linked')
    await docs.getByRole('button', { name: 'Remove link to Team handbook' }).click()
    await docs.getByRole('button', { name: 'Team handbook Linked', exact: true }).waitFor({ state: 'hidden' })
    // The original remains in the picker after unlinking.
    picker = await select('Team knowledge', 'Team handbook')
    await picker.getByRole('button', { name: 'Cancel', exact: true }).click()

    picker = await select('My Documents', 'Customer research')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    await picker.getByText('This board doesn’t have access.', { exact: true }).waitFor()
    assert.match(await picker.innerText(), /Later changes.*version history/)
    await capture('copy-warning')
    await picker.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.equal(await docs.getByRole('button', { name: /^Customer research\b/ }).count(), 0)
    picker = await select('My Documents', 'Customer research')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    await picker.getByRole('button', { name: 'Make a copy', exact: true }).click()
    await docs.getByRole('button', { name: /^Customer research\b/ }).waitFor()
    await capture('copied')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no page overflow')

    await open('linkFail=1')
    picker = await select('Team knowledge', 'Team handbook')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    await picker.getByRole('alert').waitFor()
    await capture('link-error')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    await docs.getByRole('button', { name: 'Team handbook Linked', exact: true }).waitFor()

    await open('copyFail=1&queued=1')
    picker = await select('My Documents', 'Customer research')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    await picker.getByRole('button', { name: 'Make a copy', exact: true }).click()
    await picker.getByRole('alert').waitFor()
    await capture('copy-error')
    await picker.getByRole('button', { name: 'Make a copy', exact: true }).click()
    await picker.getByText('Copying…', { exact: true }).waitFor()
    await capture('copy-progress')
    await docs.getByRole('button', { name: /^Customer research\b/ }).waitFor()

    await open('queued=1&queuedFail=1')
    picker = await select('My Documents', 'Customer research')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    await picker.getByRole('button', { name: 'Make a copy', exact: true }).click()
    await picker.getByText('Could not make a copy. Please try again.', { exact: true }).waitFor()
    await picker.getByRole('button', { name: 'Make a copy', exact: true }).click()
    await docs.getByRole('button', { name: /^Customer research\b/ }).waitFor()

    await open('unavailable=1')
    picker = await select('Team knowledge', 'Team handbook')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    const unavailable = docs.getByRole('button', { name: 'Unavailable', exact: true })
    await unavailable.waitFor()
    assert.equal(await unavailable.isDisabled(), true)
    await capture('unavailable')

    await open()
    picker = await select('Team knowledge', 'Team handbook')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    await docs.getByRole('button', { name: 'Team handbook Linked', exact: true }).click()
    await page.getByTestId('linked-document-destination')
      .getByText('Current handbook content from the linked document.', { exact: true }).waitFor()
    await open()
    picker = await select('Team knowledge', 'Release notes')
    await picker.getByRole('button', { name: 'Link', exact: true }).click()
    await docs.getByRole('button', { name: 'Release notes Linked', exact: true }).click()
    await page.getByTestId('linked-document-destination').getByText('November release', { exact: true }).first().waitFor()
    await context.close()
  }
  assert.deepEqual(errors, [], 'no uncaught browser errors')
  console.log(`Ticket document links: ${before ? 'baseline captured' : 'desktop and mobile flows passed'}`)
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: resolve(shots, 'failure-current.png') })
    console.error(await activePage.locator('body').innerText())
  }
  throw error
} finally { await browser.close(); await stopProcess(server) }
