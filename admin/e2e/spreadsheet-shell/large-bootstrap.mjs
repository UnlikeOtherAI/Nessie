// Local headless regression for the real response validator and Wasm grid.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { loadNodeModel } from '@nessie/spreadsheet/node'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = process.env.SPREADSHEET_EVIDENCE_DIR
  ?? resolve(REPO_ROOT, '.artifacts/spreadsheet-bootstrap')
const baseline = process.argv.includes('--baseline')
const model = loadNodeModel(await readFile(resolve(REPO_ROOT, 'admin/test/fixtures/q3-forecast.icalc')))
// Unique, bounded cell text makes a real large workbook without checking in a
// binary fixture or publishing anyone's uploaded records. The visible cells
// retain the existing forecast fixture's values and layout.
model.pauseEvaluation()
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
  browser = await launchBrowser()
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
      await page.goto(`${ADMIN_URL}/e2e/spreadsheet-shell/index.html`)
      await page.getByTestId('open-spreadsheet').click()
      if (recovery) {
        await page.getByText('This spreadsheet could not be opened.').waitFor()
        await page.getByRole('button', { name: 'Retry', exact: true }).click()
      }
      if (baseline) {
        await page.getByText('This spreadsheet could not be opened.').waitFor()
      } else {
        await page.locator('.ic-worksheet-sheet-canvas').waitFor()
        assert.equal(await page.getByText('This spreadsheet could not be opened.').count(), 0)
        await page.locator('.ic-worksheet-cell-outline').click({ position: { x: 70, y: 14 } })
        const address = await page.locator('.ic-formula-bar-address').textContent()
        assert.match(address.trim(), /^[A-Z]+[1-9]\d*$/)
      }
      if (!recovery) {
        await page.screenshot({ path: resolve(output, `${baseline ? 'before' : 'after'}-${viewport.width}.png`) })
      }
      assert.deepEqual(errors, [], `unexpected page errors: ${errors.join(' | ')}`)
      console.log(JSON.stringify({ viewport: viewport.width, snapshotChars: bytes.length,
        baseline, recovery, passed: true }))
    } finally {
      await context.close()
    }
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
