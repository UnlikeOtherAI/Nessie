import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'

// Reads the real admitted app. This journey never requests UOA codes, enters
// them, approves an issuer or supplies native source-owner confirmation.
const target = process.env.RETAINED_IMPORT_URL
const storageState = process.env.RETAINED_IMPORT_STORAGE_STATE
const revision = process.env.RETAINED_IMPORT_REVISION
const evidence = process.env.RETAINED_IMPORT_EVIDENCE
if (!target || !storageState || !revision || !evidence) {
  console.error('Blocked: RETAINED_IMPORT_URL, STORAGE_STATE, REVISION and EVIDENCE are required (same prefix).')
  process.exit(2)
}
if (process.env.NAV_E2E_HEADED === '1') throw new Error('Headless verification is required.')
const url = new URL(target)
assert.equal(url.searchParams.get('source'), 't3')
const enrollment = url.searchParams.get('retainedEnrollment')
const grant = url.searchParams.get('retainedGrant')
if (!enrollment && !grant) {
  console.error('Blocked: provide an existing real enrollment or grant review URL.')
  process.exit(2)
}
const output = resolve(evidence)
await mkdir(output, { recursive: true })
const browser = await launchBrowser()
const flows = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ storageState, viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const forbiddenWrites = []
    page.on('request', request => {
      if (request.method() !== 'GET' && /\/(verification|approve)$/.test(new URL(request.url()).pathname)) {
        forbiddenWrites.push(request.method())
      }
    })
    const statusPath = enrollment ? `/issuer-enrollments/${enrollment}` : `/grants/${grant}`
    const response = page.waitForResponse(reply => new URL(reply.url()).pathname.endsWith(statusPath))
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    const reply = await response
    assert.equal(reply.status(), 200, 'requires a real current-recipient review')
    const { data } = await reply.json()
    assert.equal(enrollment ? data.enrollmentId : data.grantId, enrollment ?? grant)
    const review = page.getByTestId('retained-import-review')
    await review.waitFor()
    if (enrollment && data.status === 'pending-human') {
      const approve = page.getByRole('dialog').locator('[data-nessie-private="human-approval"]')
      assert.equal(await approve.count(), 1)
      // Deliberately never click it. The genuine UOA step is a manual journey.
    }
    await page.screenshot({ path: resolve(output, `${width}-${enrollment ? 'issuer' : 'grant'}-${data.status}.png`), fullPage: true })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await review.waitFor()
    assert.equal(new URL(page.url()).searchParams.get(enrollment ? 'retainedEnrollment' : 'retainedGrant'), enrollment ?? grant)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no page overflow')
    // A transport outage must remove cached approval controls. No canned
    // successful source data is installed; recovery reads the real server again.
    const pattern = `**/api/v1/executors/retained-t3-import${statusPath}`
    await page.route(pattern, route => route.abort('failed'))
    await page.getByRole('dialog').getByRole('button', { name: 'Refresh status', exact: true }).click()
    await page.getByRole('dialog').getByText('Retained history is unavailable.', { exact: false }).waitFor()
    assert.equal(await page.getByRole('dialog').locator('[data-nessie-private="human-approval"]').count(), 0)
    await page.screenshot({ path: resolve(output, `${width}-read-unavailable.png`), fullPage: true })
    await page.unroute(pattern)
    await page.getByRole('dialog').getByRole('button', { name: 'Retry', exact: true }).click()
    await review.waitFor()
    assert.deepEqual(forbiddenWrites, [])
    flows.push({ width, status: data.status, reload: 'same-review', transportRecovery: 'real-read', humanApproval: 'not-automated' })
    await context.close()
  }
  await writeFile(resolve(output, 'result.json'), JSON.stringify({ revision, flows,
    pendingManual: ['UOA action verification', 'protected source-owner confirmation', 'publication and revocation'] }, null, 2))
} finally { await browser.close() }
