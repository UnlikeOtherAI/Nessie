// Local headless regression for the real response validator and Wasm grid.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { loadNodeModel } from '@nessie/spreadsheet/node'
import { webkit } from 'playwright-core'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = process.env.SPREADSHEET_EVIDENCE_DIR
  ?? resolve(REPO_ROOT, '.artifacts/spreadsheet-bootstrap')
const baseline = process.argv.includes('--baseline')
const engine = process.env.SPREADSHEET_E2E_ENGINE ?? 'chromium'
assert.ok(['chromium', 'webkit'].includes(engine), `unknown browser engine: ${engine}`)
const model = loadNodeModel(await readFile(resolve(REPO_ROOT, 'admin/test/fixtures/q3-forecast.icalc')))
// Unique, bounded cell text makes a real large workbook without checking in a
// binary fixture or publishing anyone's uploaded records. The visible cells
// retain the existing forecast fixture's values and layout.
model.pauseEvaluation()
model.setUserInput(0, 21, 205, 'Unlabelled entry')
for (let row = 1000; row < 1250; row += 1) {
  model.setUserInput(0, row, 1, `Synthetic import record ${row}: ${'x'.repeat(30_000)}`)
}
model.resumeEvaluation()
model.evaluate()
const bytes = Buffer.from(model.toBytes()).toString('base64')
assert.ok(bytes.length > 8_700_000, `snapshot must exercise the large-payload failure (${bytes.length})`)

const cases = [
  { width: 1280, height: 900, recovery: false },
  { width: 390, height: 844, recovery: false },
  ...(!baseline ? [{ width: 1280, height: 900, recovery: true }] : []),
]
const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = engine === 'webkit' ? await webkit.launch({ headless: true }) : await launchBrowser()
  await mkdir(output, { recursive: true })
  for (const { recovery, ...viewport } of cases) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
    try {
      // The existing shell fixture answers its API with Response.json. Replace
      // only the snapshot: the ordinary client schema and actual model loader
      // both run, through the same Open spreadsheet doorway as the small case.
      await context.addInitScript(({ bytes, recovery }) => {
        const json = Response.json.bind(Response)
        let reads = 0
        Response.json = (body, init) => {
          if (body?.data?.snapshot?.bytes !== undefined) {
            reads += 1
            return json({ ...body, data: { ...body.data,
              snapshot: { ...body.data.snapshot, bytes: recovery && reads === 1 ? 'not base64' : bytes },
            } }, init)
          }
          return json(body, init)
        }
      }, { bytes, recovery })
      const page = await context.newPage()
      page.setDefaultTimeout(60_000)
      const errors = []
      page.on('pageerror', error => errors.push(String(error)))
      const errorState = page.getByText('This spreadsheet could not be opened.')
      const readyState = page.locator('.ic-worksheet-sheet-canvas')
      await page.goto(`${ADMIN_URL}/e2e/spreadsheet-shell/index.html`)
      await page.getByTestId('open-spreadsheet').click()
      if (recovery) {
        await errorState.waitFor()
        await page.getByRole('button', { name: 'Retry', exact: true }).click()
      }
      await (baseline ? errorState : readyState).waitFor().catch(async error => {
        await page.screenshot({ path: resolve(output, `failure-${engine}-${viewport.width}.png`) })
        console.error(JSON.stringify({ engine, baseline, recovery, errors,
          body: (await page.locator('body').innerText()).slice(-4000) }))
        throw error
      })
      if (baseline) {
        assert.equal(await readyState.count(), 0)
      } else {
        assert.equal(await errorState.count(), 0)
        await page.locator('.ic-worksheet-cell-outline').click()
        const address = await page.locator('.ic-formula-bar-address').textContent()
        assert.match(address.trim(), /^[A-Z]+[1-9]\d*$/)
      }
      if (!recovery) {
        const filename = `${baseline ? 'before' : 'after'}-${engine}-${viewport.width}.png`
        await page.screenshot({ path: resolve(output, filename) })
      }
      if (!baseline && !recovery && viewport.width === 1280) {
        await page.keyboard.press('Control+f')
        const find = page.getByTestId('spreadsheet-find-popover')
        const query = find.getByLabel('Find', { exact: true })
        await query.fill('Unlabelled entry')
        await find.getByText('Sheet1 · GW21 — Unlabelled entry', { exact: true }).waitFor()
        const regex = find.getByRole('checkbox', { name: 'Search using regular expressions', exact: true })
        await regex.check()
        await query.fill('^Synthetic import record 1[01]')
        await find.getByTestId('spreadsheet-find-count').filter({ hasText: /^1 of 200$/ }).waitFor()
        await regex.uncheck()
        await query.fill('Synthetic import record')
        await find.getByTestId('spreadsheet-find-count').filter({ hasText: /^1 of 200\+$/ }).waitFor()
        await find.getByLabel('Replace with', { exact: true }).fill('Reviewed')
        await find.getByRole('button', { name: 'Replace all', exact: true }).click()
        const notice = find.getByRole('status').filter({ hasText: 'More matches remain.' })
        await notice.waitFor()
        assert.equal(await notice.innerText(), 'Replaced 200. More matches remain. Select a smaller range to continue.')
        assert.equal(await page.evaluate(() => window.__spreadsheetShell.replacements.length), 1)
      }
      assert.deepEqual(errors, [], `unexpected page errors: ${errors.join(' | ')}`)
      console.log(JSON.stringify({ engine, viewport: viewport.width, snapshotChars: bytes.length,
        baseline, recovery, passed: true }))
    } finally {
      await context.close()
    }
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
