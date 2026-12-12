import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'

// Real admitted app, read-only. A person performs native confirmation and UOA
// approval separately. This journey cannot supply, enter or request their code.
const target = process.env.EXECUTION_ISSUER_URL
const storageState = process.env.EXECUTION_ISSUER_STORAGE_STATE
const revision = process.env.EXECUTION_ISSUER_REVISION
const evidence = process.env.EXECUTION_ISSUER_EVIDENCE
if (!target || !storageState || !revision || !evidence) {
  throw new Error('Set EXECUTION_ISSUER_URL, STORAGE_STATE, REVISION and EVIDENCE with the same prefix.')
}
if (process.env.NAV_E2E_HEADED === '1') throw new Error('Headless verification is required.')
const url = new URL(target)
const id = url.searchParams.get('executionEnrollment')
if (!id || !/^[a-f0-9]{64}$/.test(id)) throw new Error('A real exact enrollment review URL is required.')
const output = resolve(evidence)
await mkdir(output, { recursive: true })
const browser = await launchBrowser()
const flows = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ storageState, viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const writes = []
    // This guard prevents accidental verification/approval even if a selector regresses.
    await page.route('**/api/v1/executors/t3/execution/**', route => {
      if (route.request().method() === 'GET') return route.continue()
      writes.push(route.request().method()); return route.abort('blockedbyclient')
    })
    const path = `/api/v1/executors/t3/execution/issuer-enrollments/${id}`
    const doorway = new URL(url)
    doorway.searchParams.delete('executionEnrollment'); doorway.searchParams.delete('executionKeys')
    await page.goto(doorway.href, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'T3 execution permission', exact: true }).click()
    // Follow the actual owning list to this exact canonical enrollment.
    await page.locator(`[data-execution-enrollment="${id}"]`).waitFor()
    const response = page.waitForResponse(reply => new URL(reply.url()).pathname === path)
    await page.locator(`[data-execution-enrollment="${id}"]`).click()
    const reply = await response
    assert.equal(reply.status(), 200, 'requires a real current-owner enrollment')
    const { data } = await reply.json()
    assert.equal(data.enrollmentId, id)
    const review = page.getByTestId('execution-issuer-review')
    await review.waitFor()
    await page.screenshot({ path: resolve(output, `${width}-real-${data.status}.png`), fullPage: true })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await review.waitFor()
    assert.equal(new URL(page.url()).searchParams.get('executionEnrollment'), id)
    const blocked = `**${path}`
    await page.route(blocked, route => route.abort('failed'))
    await page.getByRole('dialog').getByRole('button', { name: 'Refresh status', exact: true }).click()
    await page.getByText('The current permission could not be checked.', { exact: false }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Approve for this team', exact: true }).count(), 0)
    await page.screenshot({ path: resolve(output, `${width}-unavailable.png`), fullPage: true })
    await page.unroute(blocked)
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await review.waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(writes, [])
    flows.push({ width, status: data.status, doorway: 'computer-sessions-list',
      recovery: 'same-enrollment-real-read', approval: 'manual-only' })
    await context.close()
  }
  await writeFile(resolve(output, 'real-result.json'), JSON.stringify({ revision, flows,
    pendingManual: ['native protected owner proof', 'fresh action-bound UOA verification and approval',
      'same-ID uncertain request recovery', 'revocation and subsequent execution denial'] }, null, 2))
} finally { await browser.close() }
