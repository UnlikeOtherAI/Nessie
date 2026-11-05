import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of Clients › Outbox over invented data at 1280 and 390 px — the
 * list, a message on each channel, a message in each state, a list narrowed
 * to one request, the first-time Outbox and the send-back dialog — then the
 * journey a reviewer makes: change a word, see it marked, send, and land on
 * the next message told what just went. Each screen must render its headline
 * without a page error. Run with `pnpm --filter @nessie/admin test:e2e:outbox`.
 */
const output = resolve(process.env.OUTBOX_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/outbox'))
const FIXTURE = `${ADMIN_URL}/e2e/outbox/index.html`
const page = (path, query = '') => `path=${encodeURIComponent(path)}${query ? `&${query}` : ''}`
const item = (id, view) => `/comms/outbox/${id}${view ? `?view=${view}` : ''}`

const SCREENS = [
  { headline: 'The Crown & Anchor', name: 'list-to-review', query: page('/comms/outbox') },
  { headline: 'Why Rush Sales chose them', name: 'email', query: page(item('crown-and-anchor')) },
  { headline: 'Tom Hale', name: 'whatsapp', query: page(item('old-forge')) },
  { headline: 'Counts as about', name: 'sms', query: page(item('plough')) },
  { headline: 'rewrote this after the note below', name: 'rewritten', query: page(item('red-lion')) },
  { headline: 'sent this back to Rush Sales', name: 'with-agent', query: page(item('ship', 'with_agent')) },
  { headline: 'Open the conversation', name: 'sent', query: page(item('bell', 'sent')) },
  { headline: 'Nothing was sent', name: 'skipped', query: page(item('railway', 'skipped')) },
  { headline: 'Request: Bottle shops in town', name: 'request', query: page('/comms/outbox?request=bottle-shops') },
  { headline: 'Nothing to review yet', name: 'first-time', query: page('/comms/outbox', 'state=empty') },
]

const widths = (process.env.OUTBOX_WIDTHS ?? '1280,390').split(',').map(Number)
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_OUTBOX_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
const errors = []
const see = (tab, text) =>
  tab.locator('main').getByText(text, { exact: false }).locator('visible=true').first().waitFor({ timeout: 300_000 })
const shoot = async (tab, name, fullPage = true) => {
  await tab.waitForTimeout(300)
  await tab.screenshot({ animations: 'disabled', fullPage, path: resolve(output, name) })
}

try {
  await mkdir(output, { recursive: true })
  for (const width of widths) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', timezoneId: 'Europe/London',
      viewport: { height: 900, width } })
    const tab = await context.newPage()
    tab.on('pageerror', (error) => errors.push(`${width}px: ${String(error)}`))
    for (const screen of SCREENS) {
      await tab.goto(`${FIXTURE}?${screen.query}`, { timeout: 600_000 })
      await see(tab, screen.headline)
      await shoot(tab, `${screen.name}-${width}.png`, false)
    }

    // Sending back asks what to change, and offers the same note for the request's other waiting messages.
    await tab.goto(`${FIXTURE}?${page(item('crown-and-anchor'))}`)
    await see(tab, 'Why Rush Sales chose them')
    await tab.getByRole('button', { name: 'Send back to agent…' }).click()
    await tab.getByRole('dialog').getByText('Also use this note for the', { exact: false }).waitFor()
    await shoot(tab, `dialog-send-back-${width}.png`, false)
    await tab.getByRole('dialog').getByRole('button', { name: 'Send back', exact: true }).click()
    await tab.getByRole('dialog').getByText('Required').waitFor()
    await tab.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()

    // A changed word is marked and can be undone; Send moves straight to the next message.
    const subject = tab.getByRole('textbox', { name: 'Subject' })
    await subject.fill('A guest ale from three miles up the road')
    await see(tab, 'Edited from the agent’s version.')
    await shoot(tab, `edited-${width}.png`, false)
    await tab.getByRole('button', { name: 'Send email', exact: true }).click()
    await see(tab, 'Sent to The Crown & Anchor.')
    await see(tab, 'Now showing The Old Forge.')
    await see(tab, 'Tom Hale')
    await shoot(tab, `after-send-${width}.png`, false)
    await context.close()
  }
  if (errors.length > 0) throw new Error(`Page errors:\n${errors.join('\n')}`)
  console.log(`outbox e2e: ${widths.length * (SCREENS.length + 3)} screenshots in ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
