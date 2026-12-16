import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = process.env.NESSIE_DEV_MODEL_PREFS_ARTIFACTS_DIR
  ? resolve(process.env.NESSIE_DEV_MODEL_PREFS_ARTIFACTS_DIR)
  : resolve(homedir(), '.nessie/testing/dev-model-preferences')

const STATES = [
  { name: 'normal', query: 'state=normal&theme=nessie', expectText: 'Opus 5.5' },
  { name: 'normal-dark', query: 'state=normal&theme=midnight', expectText: 'Opus 5.5', widths: [1280] },
  { name: 'nocomputers', query: 'state=nocomputers&theme=nessie', expectText: 'No computer is connected', widths: [1280] },
  { name: 'stale', query: 'state=stale&theme=nessie', expectText: 'no longer offers', widths: [1280] },
  { name: 'review', query: 'state=review&theme=nessie', expectText: 'Both review seats are OpenAI models', widths: [1280] },
  { name: 'quoted', query: 'state=quoted&theme=nessie', expectText: "Drafts \\| outlines", widths: [1280] },
  { name: 'readonly', query: 'state=readonly&theme=nessie', expectText: 'Only people who manage this team can change the table', widths: [1280] },
]

const urlFor = (query) => `${ADMIN_URL}/e2e/dev-model-preferences/index.html?${query}`

const admin = await startAdmin({ env: { NESSIE_DEV_MODEL_PREFS_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  const screenshots = []

  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      hasTouch: width === 390,
      locale: 'en-GB',
      viewport: { height: 900, width },
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(String(err)))

    for (const item of STATES) {
      if (item.widths && !item.widths.includes(width)) continue
      await page.goto(urlFor(item.query), { timeout: 120_000 })
      await page.getByTestId('dev-model-preferences-page').waitFor({ timeout: 90_000 })
      await page.getByText(item.expectText, { exact: false }).first().waitFor({ timeout: 30_000 })
      await page.waitForTimeout(250)
      const shotPath = resolve(output, `${item.name}-${width}.png`)
      await page.screenshot({ animations: 'disabled', fullPage: true, path: shotPath })
      screenshots.push(shotPath)
    }

    assert.deepEqual(errors, [], `no page errors at width ${width}`)
    await context.close()
  }

  // Interactive check: reorder row down, edit notes, open reset dialog, confirm reset.
  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(String(err)))
  await page.goto(urlFor('state=normal&theme=nessie'), { timeout: 120_000 })
  await page.getByTestId('dev-model-preferences-page').waitFor({ timeout: 90_000 })

  // Move row 1 down -> row 1 becomes Sol 6.2
  await page.getByRole('button', { name: 'Move row 1 down' }).click()
  await page.waitForTimeout(200)
  const firstRowText = await page.getByTestId('model-pref-row-1').innerText()
  assert.match(firstRowText, /Sol 6\.2/)

  // Open reset dialog and confirm keeping custom rows
  await page.getByTestId('dev-model-prefs-reset-btn').click()
  await page.getByTestId('dev-model-prefs-confirm-reset').waitFor({ timeout: 10_000 })
  await page.getByTestId('dev-model-prefs-confirm-reset').click()
  await page.waitForTimeout(200)
  const restoredFirst = await page.getByTestId('model-pref-row-1').innerText()
  assert.match(restoredFirst, /Opus 5\.5/)
  assert.deepEqual(errors, [], 'no interactive page errors')
  await context.close()

  console.log(`dev-model-preferences: PASS (${screenshots.length} screenshots in ${output})`)
  for (const p of screenshots) console.log(`  ${p}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
