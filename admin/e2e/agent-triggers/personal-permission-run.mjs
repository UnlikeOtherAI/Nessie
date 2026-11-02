import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { openPage, posted, settled, assertNoSidewaysScroll } from './helpers.mjs'

const output = process.env.NESSIE_PERSONAL_AUTOMATION_UI_ARTIFACTS
if (!output) throw new Error('Set NESSIE_PERSONAL_AUTOMATION_UI_ARTIFACTS to a durable absolute directory')
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const states = ['needs_authorization', 'authorized', 'local_consent_required', 'source_unavailable', 'not_private']
const locales = process.env.NESSIE_PERSONAL_AUTOMATION_LOCALES?.split(',')
  ?? ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']
let proofs = 0
const turned = (section, toggle, checked) => toggle.and(section.locator(`[aria-checked="${checked}"]`)).waitFor()
try {
  for (const locale of locales) {
    const words = JSON.parse(await readFile(resolve('src/i18n/locales', locale, 'triggers.json'), 'utf8')).personal
    for (const width of [1280, 390]) {
      for (const state of states) {
        const options = { locale, viewport: { width, height: width === 390 ? 844 : 900 } }
        const { context, errors, page } = await openPage(browser, options,
          `personal-permission&viewer=author&permission=${state}`)
        const section = page.getByTestId('personal-automation-permission')
        if (state === 'not_private') {
          await page.getByText('My appointment check', { exact: true }).waitFor()
          assert.equal(await section.count(), 0)
        } else {
          // One switch, named for the agent; the page never asks to check again.
          const toggle = section.getByRole('switch', { name: words.label.replace('{{name}}', 'CTO'), exact: true })
          await toggle.waitFor()
          assert.equal(await toggle.isChecked(), state === 'authorized')
          assert.equal(await page.getByRole('button', { name: /check again/i }).count(), 0)
          if (state === 'source_unavailable') {
            await section.getByText(words.status.source_unavailable, { exact: false }).waitFor()
            await section.getByRole('link', { name: words.openComputer, exact: true }).waitFor()
            assert.equal(await toggle.isEnabled(), false)
          }
          await assertNoSidewaysScroll(page, `${locale}/${width}/${state}`)
          await settled(page)
          await page.screenshot({ path: resolve(output, `${locale}-${width}-${state}.png`) })
          if (state === 'needs_authorization') {
            await toggle.focus()
            await page.keyboard.press('Enter')
            await turned(section, toggle, true)
            await toggle.click()
            await turned(section, toggle, false)
            assert.deepEqual((await posted(page)).map(entry => entry.body), [
              { authorize: true, expectedRevision: 0 }, { authorize: false, expectedRevision: 1 },
            ])
          }
          if (state === 'local_consent_required') {
            // Pressed before the computer agrees, the switch waits for it rather than asking again.
            await toggle.click()
            await turned(section, toggle, true)
            await section.getByText(words.waiting.replace('{{computer}}', 'Studio Mac'), { exact: true }).waitFor()
            assert.deepEqual(await posted(page), [])
            await settled(page)
            await page.screenshot({ path: resolve(output, `${locale}-${width}-waiting.png`) })
            await page.evaluate(() => window.__personalPermissionFixture.agree())
            await page.waitForFunction(() => window.__agentTriggersFixture.posted.length === 1, null,
              { timeout: 20_000 })
            assert.deepEqual((await posted(page)).map(entry => entry.body), [{ authorize: true, expectedRevision: 0 }])
            await turned(section, toggle, true)
            assert.equal(await section.getByRole('status').count(), 0, 'the waiting line goes once it is allowed')
          }
        }
        assert.deepEqual(errors, [])
        await context.close()
        proofs += 1
      }
    }
  }
  console.log(`Private automation permission UI: ${proofs} proofs passed; artifacts: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
