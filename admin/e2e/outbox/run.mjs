import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of Clients › Outbox — the real page over a mocked API — at 1280
 * and 390 px: the list, a message on each channel, a message in each state
 * (scheduled included), a list narrowed to one request, the first-time
 * Outbox, the request card and the Inbox doorway, and the send-back and
 * schedule dialogs; then the journeys a reviewer makes: change a word, send,
 * and land on the next message told what just went; schedule one; and a send
 * the channel refuses. Each screen must render its headline without a page
 * error. Run with `pnpm --filter @nessie/admin test:e2e:outbox`.
 */
const output = resolve(process.env.OUTBOX_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/outbox'))
const FIXTURE = `${ADMIN_URL}/e2e/outbox/index.html`
const page = (path, query = '') => `path=${encodeURIComponent(path)}${query ? `&${query}` : ''}`
// The fixture's stable ids (e2e/outbox/mock-data.ts → ID).
const ID = {
  bell: '00000000-0000-4000-8000-0000000000b1', 'bottle-shops': '00000000-0000-4000-8000-0000000000e2',
  'crown-and-anchor': '00000000-0000-4000-8000-0000000000c1', george: '00000000-0000-4000-8000-0000000000c7',
  'old-forge': '00000000-0000-4000-8000-0000000000c2', plough: '00000000-0000-4000-8000-0000000000c4',
  railway: '00000000-0000-4000-8000-0000000000c6', 'red-lion': '00000000-0000-4000-8000-0000000000c3',
  ship: '00000000-0000-4000-8000-0000000000c5',
}
const item = (name, view) => `/comms/outbox/${ID[name]}${view ? `?view=${view}` : ''}`

const SCREENS = [
  { headline: 'The Crown & Anchor', name: 'list-to-review', query: page('/comms/outbox') },
  { headline: 'Why Rush Sales chose them', name: 'email', query: page(item('crown-and-anchor')) },
  { headline: '× SMS', name: 'sms', query: page(item('old-forge')) },
  { headline: 'suggests sending it', name: 'suggested', query: page(item('plough')) },
  { headline: 'rewrote this after your note', name: 'rewritten', query: page(item('red-lion')) },
  { headline: 'sent this back to Rush Sales', name: 'with-agent', query: page(item('ship', 'with_agent')) },
  { headline: 'Open the conversation', name: 'sent', query: page(item('bell', 'sent')) },
  { headline: 'Nothing was sent', name: 'skipped', query: page(item('railway', 'skipped')) },
  { headline: 'scheduled by Alex Example', name: 'scheduled', query: page(item('george', 'scheduled')) },
  { headline: 'Request: Bottle shops in town', name: 'request',
    query: page(`/comms/outbox?request=${ID['bottle-shops']}`) },
  { headline: 'Nothing to review yet', name: 'first-time', query: page('/comms/outbox', 'state=empty') },
  { headline: 'messages prepared for “Pubs within ten miles”', name: 'request-card', query: page('/fixture/card') },
  { headline: 'Sent from the Outbox: Pubs within ten miles', name: 'conversation-chip',
    query: page('/fixture/conversation') },
]

const widths = (process.env.OUTBOX_WIDTHS ?? '1280,390').split(',').map(Number)
const admin = await startAdmin({ reuseExisting: true })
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
    await see(tab, 'You edited this message.')
    await shoot(tab, `edited-${width}.png`, false)
    await tab.getByRole('button', { name: 'Send email', exact: true }).click()
    await see(tab, 'Sent to The Crown & Anchor. Now showing')
    await shoot(tab, `after-send-${width}.png`, false)

    // Scheduling asks when, says when it goes, and the message waits in Scheduled until then.
    await tab.goto(`${FIXTURE}?${page(item('plough'))}`)
    await see(tab, 'suggests sending it')
    await tab.getByRole('button', { name: 'Schedule…' }).click()
    await tab.getByRole('dialog').getByText('Goes to The Plough Inn', { exact: false }).waitFor()
    await shoot(tab, `dialog-schedule-${width}.png`, false)
    await tab.getByRole('dialog').getByRole('button', { name: 'Schedule', exact: true }).click()
    await tab.getByRole('dialog').waitFor({ state: 'detached' })
    // The mock's state lives in the page, so the Scheduled list is opened from the menu rather than a reload.
    if (width >= 768) {
      await tab.getByRole('link', { name: /^Scheduled/u }).click()
      await tab.locator('main').getByText('The Plough Inn').first().click()
      await see(tab, 'scheduled by Alex Example')
      await tab.getByRole('button', { name: 'Cancel schedule' }).waitFor()
    }

    // A send that did not leave stays on the message and says why.
    await tab.goto(`${FIXTURE}?${page(item('plough'), 'state=held')}`)
    await see(tab, 'suggests sending it')
    await tab.getByRole('button', { name: 'Send text', exact: true }).click()
    await see(tab, 'already has a conversation that is not yours to answer')
    await shoot(tab, `send-refused-${width}.png`, false)
    await context.close()
  }
  if (errors.length > 0) throw new Error(`Page errors:\n${errors.join('\n')}`)
  console.log(`outbox e2e: ${widths.length * (SCREENS.length + 5)} screenshots in ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
