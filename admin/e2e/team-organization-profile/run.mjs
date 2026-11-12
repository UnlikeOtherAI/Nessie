import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = process.env.PROFILE_SCREENSHOTS
const capture = process.argv.includes('--capture')
if (capture) {
  assert(output && path.isAbsolute(output), 'Set PROFILE_SCREENSHOTS to an external absolute directory')
  assert(!path.resolve(output).startsWith(path.resolve(import.meta.dirname, '../../..') + path.sep))
  await mkdir(output, { recursive: true })
}
assert(process.env.NAV_E2E_HEADED !== '1', 'Profile verification runs headless')
const before = process.argv.includes('--before')
// Reuse the catalog's workspace-source aliases; no production bundle is needed.
process.env.NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
let browser
const errors = []
const assertFields = async (page) => {
  const geometry = await page.locator('.settings-group').first().evaluate((group) => {
    const bounds = group.getBoundingClientRect()
    return [...group.querySelectorAll('input')].map((input) => {
      const field = input.getBoundingClientRect()
      const label = group.querySelector(`label[for="${CSS.escape(input.id)}"]`).getBoundingClientRect()
      return { inside: field.left >= bounds.left && field.right <= bounds.right,
        labelledAbove: label.height > 5 && label.bottom <= field.top, width: field.width }
    })
  })
  assert(geometry.length > 0)
  for (const field of geometry) {
    assert(field.inside, 'Input must stay inside its settings group')
    assert(field.labelledAbove, 'Each input needs a visible label above it')
    assert(field.width >= 200, 'Input must remain usable on a phone')
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow')
}
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    for (const surface of ['team', 'organization']) {
      for (const state of ['managed', 'local', 'refused']) {
        const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' })
        page.setDefaultNavigationTimeout(120_000)
        page.setDefaultTimeout(15_000)
        page.on('pageerror', (error) => errors.push(error.message))
        await page.route('**/api/**', (route) => route.fulfill({ status: 404, body: '{}' }))
        await page.goto(`${ADMIN_URL}/e2e/team-organization-profile/index.html?surface=${surface}&state=${state}`)
        const name = page.getByRole('textbox', { name: surface === 'team' ? 'Team name' : 'Organisation name', exact: true })
        await name.waitFor()
        await page.waitForFunction(() => document.querySelector('input')?.value.length > 0)
        if (!before) await assertFields(page)
        if (state === 'refused') {
          await name.fill('New studio name')
          await name.press('Tab')
          await page.getByRole('alert').waitFor()
          if (!before) await assertFields(page)
        }
        if (capture) await page.screenshot({ path: path.join(output,
          `${before ? 'before' : 'after'}-${surface}-${state}-${width}.png`), fullPage: true })
        if (!before && state !== 'refused') {
          await name.fill('New studio name')
          if (surface === 'organization') await page.getByRole('button', { name: 'Save', exact: true }).click()
          else await name.press('Tab')
          await page.waitForFunction(() => window.profileFixture.writes.length === 1)
          assert.deepEqual(await page.evaluate(() => window.profileFixture.writes[0].body), { name: 'New studio name' })
          if (surface === 'team' && state === 'managed') {
            await page.getByRole('textbox', { name: 'Team address', exact: true }).fill('new-design')
            await name.click()
            assert.equal(await page.evaluate(() => window.profileFixture.writes.length), 1, 'Address requires explicit confirmation')
            await page.getByRole('button', { name: 'Change address', exact: true }).click()
            await page.waitForFunction(() => window.profileFixture.writes.length === 2)
            assert.equal(await page.evaluate(() => window.profileFixture.writes[1].body.slug), 'new-design')
          }
        }
        await page.close()
      }
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await stopProcess(server)
}
console.log('Team and organisation profiles: desktop/phone layout, labels, rename and address confirmation passed')
