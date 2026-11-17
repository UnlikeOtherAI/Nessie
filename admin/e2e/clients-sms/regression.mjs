// Verify the existing providers through the same reader/composer changed for SMS.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { startAdmin } from '../connected-mail/servers.mjs'
import { createHarness } from '../comms/meta-harness.mjs'
import { walkInbox, walkReader, walkComposer } from '../comms/meta-inbox.mjs'

const copy = JSON.parse(await readFile(new URL('../../src/i18n/locales/en-GB/comms.json', import.meta.url), 'utf8'))

const shots = join(process.env.SMS_SHOTS_DIR ?? join(homedir(), '.nessie/testing/clients-sms-admin'), 'providers')
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
const results = []
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
let completed = false
try {
  for (const [viewport, width, height] of [['desktop', 1280, 900], ['phone', 390, 844]]) {
    const h = await createHarness(browser, { viewport, width, height, shots })
    try {
      const { page, fixture } = h
      await h.goto('/comms/conversations/' + fixture.ids.conversation)
      await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('Email regression: launch date confirmed.')
      assert.equal(await page.getByTestId('sms-segments').count(), 0)
      await page.getByRole('button', { name: copy.composer.send, exact: true }).click()
      await page.getByText('Reply sent.', { exact: true }).waitFor()
      const sent = h.posted('POST', '/conversations/' + fixture.ids.conversation + '/replies').at(-1)
      assert.equal(sent.body, 'Email regression: launch date confirmed.')
      assert.equal(sent.streamId, fixture.ids.stream)
      await page.getByRole('tab', { name: 'Note', exact: true }).click()
      await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Keep the email note internal.')
      await page.getByRole('button', { name: 'Add note', exact: true }).click()
      await page.getByText('Keep the email note internal.', { exact: true }).waitFor()
      // A posted note is labelled as the tab that wrote it: Note, then who and when.
      await page.locator('.comms-note-label').filter({ hasText: /^Note · .+ · / }).last().waitFor()
      assert.equal(await page.getByText('Internal note').count(), 0, 'a note still says Internal note')
      await h.shot('email', 'reply-and-note')
      results.push(viewport + ': email reply uses its stream, note stays internal, no SMS meter')
      await walkInbox(h)
      await walkReader(h)
      await walkComposer(h)
      assert.equal(await page.getByTestId('sms-segments').count(), 0)
      await h.close()
      results.push(viewport + ': Facebook/Instagram marks, takeover, windows, limits, refusals and reply')
      console.log('PASS existing providers: ' + viewport)
    } catch (error) {
      await h.page.screenshot({ path: join(shots, 'FAILED-' + viewport + '.png'), fullPage: true }).catch(() => {})
      await h.context.close()
      throw error
    }
  }
  completed = true
} finally {
  await writeFile(join(shots, 'results.json'), JSON.stringify({ revision, outcome: completed ? 'PASS' : 'FAIL', results }, null, 2))
  await browser.close()
  await admin.stop()
}
