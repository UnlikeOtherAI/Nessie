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
let proofs = 0
try {
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']) {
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
          await section.waitFor()
          await section.getByText(words.status[state], { exact: true }).waitFor()
          await assertNoSidewaysScroll(page, `${locale}/${width}/${state}`)
          await settled(page)
          await page.screenshot({ path: resolve(output, `${locale}-${width}-${state}.png`) })
          if (state === 'needs_authorization') {
            const allow = section.getByRole('button', { name: words.allow, exact: true })
            await allow.focus()
            await page.keyboard.press('Enter')
            await section.getByText(words.status.authorized, { exact: true }).waitFor()
            await section.getByRole('button', { name: words.revoke, exact: true }).click()
            await section.getByText(words.status.needs_authorization, { exact: true }).waitFor()
            const writes = await posted(page)
            assert.deepEqual(writes.map(entry => entry.body), [
              { authorize: true, expectedRevision: 0 }, { authorize: false, expectedRevision: 1 },
            ])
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
