import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const before = process.argv.includes('--before')
const output = resolve(process.env.NESSIE_TASK_DIALOG_ARTIFACTS_DIR
  ?? resolve(homedir(), '.nessie/testing/empty-document-folders'))
await mkdir(output, { recursive: true })
await assertFreshServersAvailable()
const server = await startAdmin()
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    await context.route('**/api/**', (route) => route.fulfill({ status: 401, contentType: 'application/json',
      body: '{"error":{"message":"signed out"}}' }))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(60_000)
    page.setDefaultNavigationTimeout(180_000)
    const open = async () => {
      await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=editable&emptyDocs=1${before ? '&legacyTicketFolder=1' : ''}`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('task-documents').waitFor()
      try {
        await page.getByTestId('task-new-spreadsheet').waitFor({ state: 'visible' })
      } catch (error) {
        console.error(await page.locator('body').innerText(), errors, server.output().slice(-4000))
        await page.screenshot({ path: resolve(output, 'failure.png') })
        throw error
      }
      await page.waitForFunction(() => window.taskDialogCalls.some((call) => call.path.endsWith('/pages')))
      if (before) await docs.getByText('Published', { exact: true }).waitFor()
      else await docs.getByText('No documents yet.', { exact: true }).waitFor()
    }
    const calls = () => page.evaluate(() => window.taskDialogCalls)
    const docs = page.getByTestId('task-documents')
    await open()
    await docs.scrollIntoViewIfNeeded()
    await page.screenshot({ path: resolve(output, `${before ? 'before' : 'after'}-empty-ticket-${width}.png`),
      animations: 'disabled' })
    if (!before) {
      assert.ok((await calls()).every((call) => call.method === 'GET'), 'opening a ticket writes nothing')
      assert.equal(await page.getByTestId('task-new-spreadsheet').isEnabled(), true)
      for (const kind of ['spreadsheet', 'note']) {
        if (kind === 'note') await open()
        await docs.getByRole('button', { name: kind === 'note' ? 'New note' : 'New spreadsheet', exact: true }).click()
        assert.ok((await calls()).every((call) => call.method === 'GET'), 'starting a draft writes nothing')
        await docs.getByRole('textbox', { name: kind === 'note' ? 'Note title' : 'Spreadsheet title', exact: true })
          .fill(kind === 'note' ? 'First note' : 'First spreadsheet')
        await docs.getByRole('button', { name: 'Create', exact: true }).click()
        await page.waitForFunction(() => window.taskDialogCalls.some((call) => call.method === 'POST'))
        const writes = (await calls()).filter((call) => call.method === 'POST')
        assert.equal(writes.length, 1)
        assert.ok(writes[0].path.endsWith('/pages'))
        assert.equal(writes[0].body.kind, kind === 'note' ? 'document' : 'spreadsheet')
        assert.equal('parentPageId' in writes[0].body, false)
        await docs.getByRole('button', { name: kind === 'note' ? /First note/ : /First spreadsheet/ }).waitFor()
      }
      assert.deepEqual(errors, [])
    }
    await context.close()
  }
} finally { await browser.close(); await stopProcess(server) }
console.log(`Empty ticket documents: ${before ? 'baseline captured' : 'desktop and phone flows passed'}`)
