import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'

// Root supplies an isolated fixture server in its serial lane. This runner
// starts no server, never contacts production and writes evidence outside Git.
const target = process.env.EXECUTION_ISSUER_FIXTURE_URL
const evidence = process.env.EXECUTION_ISSUER_EVIDENCE
const revision = process.env.EXECUTION_ISSUER_REVISION
if (!target || !evidence || !revision) throw new Error('Fixture URL, external evidence directory and revision are required.')
if (process.env.NAV_E2E_HEADED === '1') throw new Error('Headless verification is required.')
const browser = await launchBrowser()
const output = resolve(evidence)
await mkdir(output, { recursive: true })
const results = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      hasTouch: width === 390, isMobile: width === 390 })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    for (const state of ['pending-local', 'pending-human', 'pending-human&code=1', 'active', 'expired', 'revoked',
      'active&revoke=1', 'pending-human&error=1', 'pending-human&pending=1']) {
      await page.goto(`${target}?status=${state}`, { waitUntil: 'domcontentloaded' })
      const dialog = page.getByRole('dialog')
      await dialog.getByTestId('execution-issuer-review').waitFor()
      await dialog.getByRole('button', { name: 'Close', exact: true }).click({ trial: true })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow')
      assert.equal(await dialog.locator('input:not([disabled])').count(), state.includes('code=1') ? 2 : 0)
      if (state === 'pending-local' || state === 'expired' || state === 'revoked') {
        assert.equal(await dialog.getByRole('button', { name: 'Approve for this team', exact: true }).count(), 0)
      }
      if (state.includes('code=1')) assert.equal(await dialog.getByRole('button', { name: 'Approve for this team' }).isDisabled(), true)
      if (width === 390) {
        assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true)
        const heights = await dialog.locator('button,input').evaluateAll(controls =>
          controls.map(control => control.getBoundingClientRect().height))
        assert.ok(heights.every(height => height >= 44), `${state}: touch targets ${JSON.stringify(heights)}`)
        const action = dialog.getByRole('button').last()
        await action.scrollIntoViewIfNeeded()
        const reachable = await action.evaluate(button => {
          const bounds = button.getBoundingClientRect()
          return bounds.top >= 0 && bounds.bottom <= innerHeight
        })
        assert.ok(reachable, 'dialog actions remain reachable after scrolling')
      }
      const name = state.replaceAll('&', '-').replaceAll('=', '-')
      await page.screenshot({ path: resolve(output, `${width}-${name}.png`), fullPage: true, animations: 'disabled' })
      results.push({ width, state, evidence: `${width}-${name}.png`, authority: 'synthetic-presentation-only' })
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(output, 'render-result.json'), JSON.stringify({ revision, results }, null, 2))
} finally { await browser.close() }
