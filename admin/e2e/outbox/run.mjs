import assert from 'node:assert/strict'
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
 * schedule dialogs; then the journeys a reviewer makes: read the message
 * above the agent's reasoning, fold one part of it and find it still folded
 * on the next message and after a reload; change a word, send,
 * and land on the next message told what just went; schedule one; a send
 * the channel refuses; an edit somebody else's change refuses; an edit the
 * server cannot save, which stops the answer; and an edit made just before
 * leaving the Outbox. Each screen must render its headline without a page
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
  { headline: 'Revision history', name: 'rewritten', query: page(item('red-lion')) },
  { headline: 'sent this back to Rush Sales', name: 'with-agent', query: page(item('ship', 'with_agent')) },
  { headline: 'Open the conversation', name: 'sent', query: page(item('bell', 'sent')) },
  { headline: 'chose not to send this', name: 'skipped', query: page(item('railway', 'skipped')) },
  { headline: 'scheduled by Alex Example', name: 'scheduled', query: page(item('george', 'scheduled')) },
  { headline: 'Request: Bottle shops in town', name: 'request',
    query: page(`/comms/outbox?request=${ID['bottle-shops']}`) },
  { headline: 'Nothing to review yet', name: 'first-time', query: page('/comms/outbox', 'state=empty') },
  { headline: 'messages prepared for “Pubs within ten miles”', name: 'request-card', query: page('/fixture/card') },
  { headline: 'Sent from the Outbox: Pubs within ten miles', name: 'conversation-chip',
    query: page('/fixture/conversation') },
]

const widths = (process.env.OUTBOX_WIDTHS ?? '1280,390').split(',').map(Number)
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_OUTBOX_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
const errors = []
const OTHER_SUBJECT = 'A word from another reviewer' // e2e/outbox/mock-api.ts → OTHER_SUBJECT
const see = (tab, text) =>
  tab.locator('main').getByText(text, { exact: false }).locator('visible=true').first().waitFor({ timeout: 300_000 })
const FOLDS = ['reason', 'findings', 'evidence']
const foldRow = (tab, name) => tab.locator(`[data-testid="outbox-fold-${name}"] > summary`)
const assertFolds = async (tab, width, expected, when) => {
  const open = []
  for (const name of FOLDS) {
    if (await tab.locator(`[data-testid="outbox-fold-${name}"]`).evaluate((details) => details.open)) open.push(name)
  }
  if (open.join() !== expected.join()) throw new Error(`${width}px: open ${when} were ${open.join()}, not ${expected.join()}`)
}
const assertMessageFirst = async (tab, width) => {
  const top = async (locator) => (await locator.boundingBox())?.y ?? Number.NaN
  const to = await top(tab.getByRole('textbox', { name: 'To', exact: true }))
  const subject = await top(tab.getByRole('textbox', { name: 'Subject' }))
  const reasoning = await top(tab.locator('main').getByRole('heading', { name: 'Why this message' }))
  if (!(to < subject && subject < reasoning)) {
    throw new Error(`${width}px: expected recipient (${to}) above subject (${subject}) above reasoning (${reasoning})`)
  }
}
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
    await tab.goto(`${FIXTURE}?${page('/comms/sales-lifecycle')}`, { waitUntil: 'domcontentloaded', timeout: 600_000 })
    const guidance = tab.getByRole('textbox', { name: 'When to use Prospect' })
    await guidance.fill('Offer a sample once a buyer asks to taste it.')
    await tab.getByRole('button', { name: 'Save changes' }).click()
    await see(tab, 'Stages saved.')
    await tab.goto(`${FIXTURE}?${page('/comms/sales-lifecycle', 'state=readonly')}`)
    await tab.getByRole('heading', { name: 'Prospect', exact: true }).waitFor()
    assert.equal(await tab.getByRole('button', { name: 'Save changes' }).count(), 0)
    await tab.goto(`${FIXTURE}?${page('/comms/outbox?lifecycle=interested')}`)
    await tab.getByRole('button', { name: 'Contacted · Cold', exact: true }).click()
    await see(tab, 'The Bell')
    if (width >= 768) {
      await tab.goto(`${FIXTURE}?${page('/comms/outbox')}`)
      await tab.getByRole('link', { name: /Contacted · Cold/ }).click()
      await see(tab, 'The Bell')
      await tab.goto(`${FIXTURE}?${page('/comms/outbox', 'state=empty')}`)
      await see(tab, 'Nothing to review yet')
      assert.equal(await tab.getByRole('button', { name: 'LIFECYCLE', exact: true }).count(), 0)
      await tab.goto(`${FIXTURE}?${page('/comms/outbox', 'state=legacy')}`)
      await tab.getByRole('link', { name: /Not sent yet/ }).click()
      assert.equal(await tab.getByRole('button', { name: 'LIFECYCLE', exact: true }).count(), 1)
      await shoot(tab, 'outbox-lifecycle-unsent-' + width + '.png', false)
    } else {
      await tab.goto(`${FIXTURE}?${page('/comms/outbox?unsent=true', 'state=legacy')}`)
    }
    await see(tab, 'Not sent yet')
    await see(tab, 'The Crown & Anchor')
    await see(tab, 'The George')
    await see(tab, 'The Ship')
    assert.equal(await tab.locator('main').getByText('The Railway').count(), 0)
    await tab.getByRole('tab', { name: /^Scheduled/ }).click()
    await tab.locator('main').getByText('The Crown & Anchor').waitFor({ state: 'detached' })
    await see(tab, 'The George')
    // Removing one filter preserves the selected category and any other filters.
    const queue = tab.locator('main')
    const removeUnsent = queue.getByRole('button', { name: 'Remove Not sent yet', exact: true })
    await removeUnsent.click()
    await queue.getByText('Not sent yet', { exact: true }).waitFor({ state: 'detached' })
    await queue.getByRole('tab', { name: /^Scheduled/, selected: true }).waitFor()
    await queue.getByRole('tab', { name: /^Sent/ }).waitFor()
    await queue.getByRole('tab', { name: /^Won’t send/ }).click()
    await see(tab, 'The Railway')
    await tab.goto(`${FIXTURE}?${page(`/comms/outbox?unsent=true&request=${ID['bottle-shops']}`, 'state=legacy')}`)
    const removeRequest = queue.getByRole('button', { name: 'Remove Request: Bottle shops in town', exact: true })
    await removeRequest.waitFor()
    await removeUnsent.click()
    await removeUnsent.waitFor({ state: 'detached' })
    await queue.getByRole('tab', { name: /^To review/, selected: true }).waitFor()
    await see(tab, 'Hop & Bottle')
    assert.equal(await queue.getByText('The Crown & Anchor', { exact: true }).count(), 0)
    await removeRequest.click()
    await see(tab, 'The Crown & Anchor')

    // Send all confirms only loaded drafts. Cancel, load another, then check the
    // mocked server leaves the next page waiting for its own review.
    await tab.goto(`${FIXTURE}?${page('/comms/outbox', 'state=paged')}`)
    const sendAll = queue.getByRole('button', { name: 'Send all', exact: true })
    const confirm = tab.getByRole('dialog')
    await sendAll.click()
    await confirm.getByText('Send 1 message?', { exact: true }).waitFor()
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
    await queue.getByRole('button', { name: 'Load more messages' }).click()
    await see(tab, 'The Old Forge')
    await sendAll.click()
    await confirm.getByText('Send 2 messages?', { exact: true }).waitFor()
    await confirm.getByRole('button', { name: 'Send all', exact: true }).click()
    await see(tab, 'Sending 2 messages in paced batches.')
    await see(tab, 'The Red Lion')
    await queue.getByRole('tab', { name: /^Scheduled/ }).click()
    await see(tab, 'The Crown & Anchor')
    await see(tab, 'The Old Forge')
    assert.equal(await queue.getByText('The Red Lion', { exact: true }).count(), 0)

    await tab.goto(`${FIXTURE}?${page('/comms/outbox', 'state=empty')}`)
    await see(tab, 'Nothing to review yet')
    for (const [name, hint] of [
      [/^Scheduled/, 'Nothing is scheduled.'],
      [/^With the agent/, 'No messages are with an agent.'],
      [/^Sent/, 'No sent messages in this list.'],
      [/^Won’t send/, 'No messages here.'],
    ]) {
      await queue.getByRole('tab', { name }).click()
      await see(tab, hint)
      assert.equal(await queue.getByText('Nothing to review yet').count(), 0)
    }
    await queue.getByRole('tab', { name: /^To review/ }).click()
    await see(tab, 'Nothing to review yet')

    await tab.goto(`${FIXTURE}?${page('/comms/outbox?view=sent', 'state=historical-bounce')}`)
    await see(tab, 'No sent messages in this list.')
    await tab.getByRole('button', { name: 'Filters' }).click()
    const outcome = tab.getByRole('dialog').getByRole('combobox', { name: 'Email outcome' })
    await outcome.selectOption('bounced')
    await tab.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
    await see(tab, 'The Bell')
    await tab.getByRole('button', { name: 'Filters' }).click()
    await outcome.selectOption('failed_address')
    await tab.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
    await see(tab, 'No emails match this outcome.')
    for (const screen of SCREENS) {
      await tab.goto(`${FIXTURE}?${screen.query}`, { timeout: 600_000 })
      await see(tab, screen.headline)
      await shoot(tab, `${screen.name}-${width}.png`, false)
      if (screen.name === 'rewritten') {
        const history = tab.locator('details').filter({ has: tab.getByText('Revision history', { exact: true }) })
        const summary = history.locator('summary')
        const note = tab.getByText("Don't quote the price — invite them to a tasting instead.", { exact: true })
        assert.equal(await note.count(), 0)
        await summary.click()
        await history.getByText('rewrote this after your note', { exact: false }).waitFor()
        await note.waitFor()
        await summary.click()
        await note.waitFor({ state: 'detached' })
      }
    }

    const opens = tab.getByRole('switch', { name: 'Track opens' })
    await tab.goto(FIXTURE + '?' + page('/comms/email-tracking'))
    await opens.waitFor()
    if (!await opens.isChecked()) throw new Error('Team tracking should start on')
    await shoot(tab, 'tracking-settings-' + width + '.png', false)
    await opens.click()
    await tab.waitForFunction(() => document.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'false')
    await tab.goto(FIXTURE + '?' + page(item('red-lion')))
    await opens.waitFor()
    if (!await opens.isChecked()) throw new Error('Email tracking should start on')
    await opens.click()
    if (await opens.isChecked()) throw new Error('Email tracking stayed on')

    // The message comes first, then the reasoning; a part folded on one message stays folded on the next one
    // and after a reload, and opens again from the same row.
    await tab.goto(`${FIXTURE}?${page(item('crown-and-anchor'))}`)
    await see(tab, 'Why Rush Sales chose them')
    // Verify the right-hand indicator stack (seen after open, tracking, revision) and Send All double paperplane.
    if (width >= 768) {
      await tab.locator('[data-indicator="seen"]').first().waitFor()
      await tab.locator('[data-indicator="tracking"]').first().waitFor()
      await tab.locator('[data-indicator="revision"]').first().waitFor()
      await tab.getByRole('button', { name: 'Send all' }).waitFor()
    }
    await assertMessageFirst(tab, width)
    await assertFolds(tab, width, ['reason', 'findings', 'evidence'], 'on first open')
    await shoot(tab, `folds-open-${width}.png`, false)
    await foldRow(tab, 'findings').click()
    await assertFolds(tab, width, ['reason', 'evidence'], 'after folding What it found')
    await tab.locator('[data-testid="outbox-fold-evidence"]').scrollIntoViewIfNeeded()
    await shoot(tab, `folds-collapsed-${width}.png`, false)
    if (width >= 768) await tab.locator('main').getByText('The Red Lion').first().click()
    else await tab.goto(`${FIXTURE}?${page(item('red-lion'))}`)
    await tab.getByRole('textbox', { name: 'To', exact: true }).waitFor()
    await assertFolds(tab, width, ['reason', 'evidence'], 'on the next message')
    // The fixture's address names the message it opens, and a click in the list moves only the app's own route,
    // so the wide layout reloads the Red Lion from its own address.
    if (width >= 768) await tab.goto(`${FIXTURE}?${page(item('red-lion'))}`)
    else await tab.reload()
    await tab.getByRole('textbox', { name: 'To', exact: true }).waitFor()
    await assertFolds(tab, width, ['reason', 'evidence'], 'after a reload')
    await foldRow(tab, 'findings').click()
    await assertFolds(tab, width, ['reason', 'findings', 'evidence'], 'after opening it again')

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
    const to = tab.getByRole('textbox', { name: 'To', exact: true })
    const cc = tab.getByRole('textbox', { name: 'Cc', exact: true })
    const sendEmail = tab.getByRole('button', { name: 'Send email', exact: true })
    const from = tab.getByRole('combobox', { name: 'From' })
    await from.selectOption({ label: 'orders@rush.example' })
    if (await from.getByRole('option', { name: 'read-only@rush.example' }).count()) {
      throw new Error('A mailbox without sending access appeared in From')
    }
    if (await cc.count()) throw new Error('Cc was revealed before pressing its button')
    await tab.getByRole('button', { name: 'Cc', exact: true }).click()
    await cc.fill('invalid')
    await see(tab, 'Enter valid email addresses')
    if (await sendEmail.isEnabled()) throw new Error('Send was enabled with an invalid Cc')
    await cc.fill('owner@crown-anchor.example')
    await to.fill('manager@crown-anchor.example, team@crown-anchor.example')
    await sendEmail.click()
    await see(tab, 'Sent to manager@crown-anchor.example, team@crown-anchor.example.')
    await shoot(tab, `after-send-${width}.png`, false)
    if (width >= 768) {
      await tab.getByRole('link', { name: /^Sent/u }).click()
      await tab.locator('main').getByText('The Crown & Anchor').first().click()
      await see(tab, 'owner@crown-anchor.example')
      await see(tab, 'orders@rush.example')
    }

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

    await tab.goto(`${FIXTURE}?${page(item('crown-and-anchor'))}`)
    await see(tab, 'Why Rush Sales chose them')
    await opens.click()
    await from.selectOption({ label: 'orders@rush.example' })
    await to.fill('manager@crown-anchor.example')
    await tab.getByRole('button', { name: 'Cc', exact: true }).click()
    await cc.fill('owner@crown-anchor.example')
    if (await opens.isChecked()) throw new Error('Addressing edits switched open tracking back on')
    await tab.getByRole('button', { name: 'Schedule…' }).click()
    await tab.getByRole('dialog').getByText(/sent from orders@rush\.example/u).waitFor()
    await tab.getByRole('dialog').getByText(/^Goes to manager@crown-anchor.example/u).waitFor()
    await tab.getByRole('dialog').getByRole('button', { name: 'Schedule', exact: true }).click()
    await tab.getByRole('dialog').waitFor({ state: 'detached' })

    // A send that did not leave stays on the message and says why.
    await tab.goto(`${FIXTURE}?${page(item('plough'), 'state=held')}`)
    await see(tab, 'suggests sending it')
    await tab.getByRole('button', { name: 'Send text', exact: true }).click()
    await see(tab, 'already has a conversation that is not yours to answer')
    await shoot(tab, `send-refused-${width}.png`, false)

    // Somebody else's change wins: the edit is refused, not saved over theirs, and their words show at once.
    await tab.goto(`${FIXTURE}?${page(item('crown-and-anchor'), 'state=changed')}`)
    await see(tab, 'Why Rush Sales chose them')
    await subject.fill('Our own subject line')
    await see(tab, 'This message changed since you opened it.')
    await see(tab, OTHER_SUBJECT)
    await see(tab, 'Our own subject line')
    if (await sendEmail.count()) throw new Error('Send was offered during a conflict')
    await shoot(tab, `edit-conflict-${width}.png`, false)
    await tab.getByRole('button', { name: 'Reapply my changes' }).click()
    if (await subject.inputValue() !== 'Our own subject line') throw new Error('Reapply lost the local subject')
    await sendEmail.click()
    await see(tab, 'Sent to The Crown & Anchor')

    // The sent item is reachable by its exact ID from outside the current queue.
    await tab.goto(`${FIXTURE}?${page(item('bell'))}`)
    await tab.getByText('Revision history', { exact: true }).click()
    await tab.getByRole('button', { name: /^Version 22 · Rush Sales ·/u }).waitFor()
    await tab.getByRole('button', { name: 'Older versions' }).click()
    await tab.getByRole('alert').waitFor()
    await tab.getByRole('button', { name: 'Retry' }).click()
    await tab.getByRole('button', { name: /^Version 1 ·/u }).click()
    await tab.getByRole('alert').waitFor()
    await tab.getByRole('button', { name: 'Retry' }).click()
    await see(tab, 'Original draft for the Bell')
    await see(tab, 'before@bell.example')

    // An edit the server cannot save stops the answer, and the edit stays.
    await tab.goto(`${FIXTURE}?${page(item('crown-and-anchor'), 'state=unsaved')}`)
    await see(tab, 'Why Rush Sales chose them')
    const checkBatch = async count => {
      await sendAll.click()
      await confirm.getByText(`Send ${count} messages?`, { exact: true }).waitFor()
      await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
      await confirm.waitFor({ state: 'detached' })
    }
    const savedSubject = await subject.inputValue()
    if (width >= 768) await checkBatch(5)
    await subject.fill('Refused autosave')
    const failedSave = queue.getByText('That did not work. Try again.', { exact: true })
    await failedSave.waitFor()
    if (width >= 768) await checkBatch(4)
    await queue.getByRole('button', { name: 'Undo my edits', exact: true }).click()
    await failedSave.waitFor({ state: 'detached' })
    assert.equal(await subject.inputValue(), savedSubject)
    if (width >= 768) await checkBatch(5)

    await subject.fill('Kept while the save fails')
    await tab.getByRole('button', { name: 'Don’t send', exact: true }).click()
    await see(tab, 'That did not work. Try again.')
    await tab.getByRole('button', { name: 'Don’t send', exact: true }).waitFor()
    if (await subject.inputValue() !== 'Kept while the save fails') throw new Error(`${width}px: the edit was lost`)

    // An edit made just before leaving the Outbox is saved on the way out.
    if (width >= 768) {
      tab.once('dialog', dialog => dialog.accept())
      await tab.goto(`${FIXTURE}?${page(item('crown-and-anchor'))}`)
      await see(tab, 'Why Rush Sales chose them')
      await subject.fill('Saved on the way out')
      await tab.getByRole('link', { name: 'Contact forms' }).click()
      await see(tab, 'A page outside the Outbox.')
      await tab.getByRole('link', { name: /^To review/u }).click()
      await tab.locator('main').getByText('The Crown & Anchor').first().click()
      await see(tab, 'Why Rush Sales chose them')
      if (await subject.inputValue() !== 'Saved on the way out') throw new Error('The edit made before leaving was lost')
    }
    await context.close()
  }
  if (errors.length > 0) throw new Error(`Page errors:\n${errors.join('\n')}`)
  console.log(`outbox e2e: ${widths.length * (SCREENS.length + 8)} screenshots in ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
