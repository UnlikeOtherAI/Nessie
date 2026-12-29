import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve, relative, isAbsolute } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const directory = process.env.CODING_CONSENT_EVIDENCE_DIR
if (!directory) throw new Error('Set CODING_CONSENT_EVIDENCE_DIR outside the worktree.')
const inside = relative(REPO_ROOT, resolve(directory))
assert.ok(inside && (inside.startsWith('..') || isAbsolute(inside)))
await mkdir(directory, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    for (const state of ['coding-permissions', 'coding-execute-only']) {
      await page.goto(`${ADMIN_URL}/e2e/your-guy/index.html?state=${state}`)
      await page.getByRole('heading', { name: 'Connect a program' }).waitFor()
      const all = page.getByRole('checkbox', { name: 'All requested permissions' })
      assert.equal(await all.isChecked(), true)
      await all.uncheck()
      await page.getByRole('button', { name: /^(Tick|Check) all$/ }).click()
      await page.getByRole('button', { name: 'Clear all' }).click()
      const read = page.getByRole('checkbox', { name: 'Read Dev work and computers', exact: true })
      const execute = page.getByRole('checkbox', { name: 'Manage Dev work and computers', exact: true })
      await execute.waitFor()
      assert.equal(await execute.isChecked(), false)
      if (state === 'coding-permissions') assert.equal(await read.isChecked(), false)
      else assert.equal(await read.count(), 0, 'unrequested read permission is not offered')
      await execute.check()
      assert.equal(await execute.isChecked(), true)
      if (state === 'coding-permissions') {
        assert.equal(await read.isChecked(), false, 'execution must not select read')
        await read.check()
        await execute.uncheck()
        assert.equal(await read.isChecked(), true, 'read remains independently selected')
        await read.uncheck()
      } else await execute.uncheck()
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.screenshot({ path: resolve(directory, `${state}-${width}.png`),
        fullPage: true, animations: 'disabled' })
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Coding consent choices verified at desktop and phone widths.')
} finally { await browser?.close(); await stopProcess(server) }
