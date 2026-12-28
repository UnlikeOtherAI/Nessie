// Captures named fixture states. Usage: node e2e/projects-docs/capture.mjs <outDir> <name...>
// Each case: fixture query, viewport, and optional steps run before the shot.
import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { cases } from './cases.mjs'

const [outDir, ...names] = process.argv.slice(2)
const origin = process.env.NAV_E2E_ADMIN_PORT || process.env.NESSIE_ADMIN_PORT ? ADMIN_URL : 'http://127.0.0.1:5484'
const browser = await launchBrowser()
for (const name of names.length ? names : Object.keys(cases)) {
  const spec = cases[name]
  const context = await browser.newContext({ deviceScaleFactor: spec.scale ?? 2, hasTouch: spec.width < 600,
    viewport: { height: spec.height ?? 800, width: spec.width ?? 1280 } })
  const page = await context.newPage()
  const seen = new Set()
  page.on('console', (m) => { if (['warning', 'error'].includes(m.type()) && !seen.has(m.text())) { seen.add(m.text()); console.log(`  [${m.type()}]`, m.text().slice(0, 240)) } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await spec.prepare?.(page)
  await page.goto(`${origin}/e2e/projects-docs/index.html?${new URLSearchParams(spec.query ?? {})}`, { timeout: 240000 })
  await page.locator('[data-ready="true"]').waitFor({ timeout: 240000 })
  await page.waitForTimeout(2000)
  for (const step of spec.steps ?? []) { await step(page); await page.waitForTimeout(900) }
  assert.deepEqual(errors, [], name)
  assert.equal(await page.getByText('Unexpected Application Error!', { exact: true }).count(), 0, name)
  const clip = spec.clip ? await spec.clip(page) : undefined
  await page.screenshot({ path: `${outDir}/${name}.png`, ...(clip ? { clip } : {}) })
  console.log('==', name)
  await context.close()
}
await browser.close()
