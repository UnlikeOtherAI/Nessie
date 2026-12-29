import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT, adminMode } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkPolicySaves } from './policy-saves.mjs'

// Drive a room's Details › How agents respond through the real panel. The
// fixture substitutes only storage; API permissions, classification and
// worker execution have their own tests.
const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/channel-decisions')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const errors = []
const at = (page) => decodeURIComponent(new URL(page.url()).searchParams.get('at') ?? '')
const writeCount = (page) => page.evaluate(() => window.__channelDecisionsFixture.writes.length)
/** Press a control that saves itself and wait for that save to land, never for a line an earlier one left. */
const saveAndLand = async (page, button) => {
  const before = await writeCount(page)
  await button.click()
  await page.waitForFunction((count) => window.__channelDecisionsFixture.writes.length > count, before)
}
/** Leave a typed field and wait for what it saved to land. */
const leaveAndLand = async (page, field) => {
  const before = await writeCount(page)
  await field.blur()
  await page.waitForFunction((count) => window.__channelDecisionsFixture.writes.length > count, before)
}
try {
  const html = await (await fetch(ADMIN_URL)).text()
  if (adminMode() === 'dev') assert.ok(html.includes('@vite/client'), 'verification must use the worktree dev server')
  await mkdir(screenshots, { recursive: true })
  // The assertions read the en-GB catalogue, whatever the host browser's language.
  const page = await browser.newPage({ locale: 'en-GB', viewport: { width: 1100, height: 900 } })
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/auth/')) errors.push('Unexpected session request in Details')
  })
  await page.goto(`${ADMIN_URL}/e2e/channel-decisions/index.html`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Details', exact: true }).waitFor({ timeout: 120_000 })
  const details = page.getByTestId('conversation-details')
  // The section strip, whether it shows its tabs or — in the sheet's width —
  // has folded into a menu naming the section on screen.
  const chooseSection = async (label) => {
    const tab = page.getByRole('tab', { name: label, exact: true })
    if (await tab.count()) return tab.click()
    await page.locator('button.tabbar-trigger[aria-label="Details sections"]').click()
    await page.locator('[role="listbox"][aria-label="Details sections"] .tabbar-option', { hasText: label }).click()
  }
  const shownSection = () => page.evaluate(() => {
    const tab = document.querySelector('[aria-label="Details sections"] [role="tab"][aria-selected="true"]')
    return (tab ?? document.querySelector('button.tabbar-trigger[aria-label="Details sections"]'))?.textContent?.trim()
  })
  const open = async () => {
    if (await details.count() === 0) await page.getByRole('button', { name: 'Details', exact: true }).click()
    await details.waitFor()
    await chooseSection('How agents respond')
  }

  await open()
  await page.waitForFunction(() => new URLSearchParams(
    new URL(`http://x${decodeURIComponent(new URLSearchParams(location.search).get('at') ?? '')}`).search,
  ).get('section') === 'responses')
  const address = new URL(`http://x${at(page)}`)
  assert.equal(address.pathname.endsWith('/info'), true, 'Details is its route')
  assert.equal(address.searchParams.get('tab'), 'messages', 'the conversation tab survives opening Details')
  assert.equal(
    await page.evaluate(() => window.__channelDecisionsFixture.actions.at(-1)),
    'REPLACE',
    'a section switch replaces the entry, never pushes one',
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await details.waitFor({ timeout: 120_000 })
  assert.equal(await shownSection(), 'How agents respond', 'the section survives a reload')

  const enable = page.getByRole('switch', { name: 'Use Jev for this channel' })
  assert.equal(await enable.isChecked(), false)
  // The switch saves as it is pressed: the saved policy, switched on.
  await saveAndLand(page, enable)
  const switchedOn = await page.evaluate(() => window.__channelDecisionsFixture.writes.at(-1))
  assert.equal(switchedOn.decisionPolicy.enabled, true)
  assert.equal('topic' in switchedOn, false, 'the switch sends the policy and nothing of the room')
  // Words save when typing rests or the field is left; there is no Save button.
  await page.getByLabel('Channel guidance').fill('Keep the conversation useful. Record settled decisions once.')
  await leaveAndLand(page, page.getByLabel('Channel guidance'))
  await page.getByLabel('Minimum confidence (%)').fill('85')
  await leaveAndLand(page, page.getByLabel('Minimum confidence (%)'))
  await page.getByText('Acknowledgements (4)', { exact: true }).click()
  const reaction = page.getByRole('group', { name: 'Reaction 1', exact: true })
  await reaction.getByLabel('When to use it').fill('Rozumím aktualizaci a není potřeba odpověď.')
  await page.getByText('Acknowledgements (4)', { exact: true }).click()
  await page.getByRole('button', { name: 'Add decision', exact: true }).click()
  const decision = page.getByRole('region', { name: 'Decision 1', exact: true })
  await decision.getByLabel('Decision name').fill('decision-log')
  await decision.getByLabel('What should be decided?').fill('What stage has this product decision reached?')
  const outcome = (number) => decision.getByRole('group', { name: `Outcome ${number}`, exact: true })
  await outcome(1).getByLabel('Outcome name').fill('confirmed')
  await outcome(1).getByLabel('When to choose this outcome').fill('The participants have settled a decision.')
  const agentId = await page.evaluate(() => window.__channelDecisionsFixture.agentId)
  await outcome(1).getByLabel('Next action').selectOption(agentId)
  await outcome(1).getByLabel('Work for the agent').fill('Update the decision log with the decision and its reasoning.')
  for (const [index, name, description] of [
    [3, 'proposed', 'A possible decision is being discussed.'],
    [4, 'superseded', 'A newer decision replaces an earlier one.'],
  ]) {
    await decision.getByRole('button', { name: 'Add outcome', exact: true }).click()
    await outcome(index).getByLabel('Outcome name').fill(name)
    await outcome(index).getByLabel('When to choose this outcome').fill(description)
  }
  // An invalid policy is held: it never reaches the API, and the rule is said by its field.
  await outcome(4).getByLabel('Outcome name').fill('confirmed')
  await outcome(4).getByLabel('Outcome name').blur()
  await page.getByRole('alert').filter({ hasText: 'Option IDs must be unique' }).waitFor()
  await page.waitForTimeout(1_200)
  assert.equal(await page.evaluate(() => window.__channelDecisionsFixture.writes.some((write) => {
    const ids = write.decisionPolicy?.questions?.[0]?.options?.map((option) => option.id) ?? []
    return new Set(ids).size !== ids.length
  })), false, 'an invalid policy never reaches the API')
  assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).count(), 0, 'and there is no Save')
  // Put right, the policy holds again: what is stored is the valid one, and the
  // field's rule goes when the field is left.
  await outcome(4).getByLabel('Outcome name').fill('superseded')
  await outcome(4).getByLabel('Outcome name').blur()
  await page.getByRole('alert').filter({ hasText: 'Option IDs must be unique' }).waitFor({ state: 'detached' })
  await page.waitForFunction(() => window.__channelDecisionsFixture.saved().decisionPolicy?.questions?.[0]?.options
    ?.some((option) => option.id === 'superseded'))
  const saved = await page.evaluate(() => window.__channelDecisionsFixture.saved())
  assert.equal(saved.topic, 'Weekly product decisions')
  assert.equal(saved.decisionPolicy.minimumProbability, 0.85)
  assert.deepEqual(saved.decisionPolicy.questions[0].options.map((option) => option.id), [
    'confirmed', 'unrelated', 'proposed', 'superseded',
  ])
  assert.equal(saved.decisionPolicy.questions[0].options[0].followUp.agentId, agentId)
  assert.equal(saved.decisionPolicy.questions[0].options[1].followUp, undefined)
  assert.equal('topic' in (await page.evaluate(() => window.__channelDecisionsFixture.writes.at(-1))), false,
    'saving decisions sends the policy and nothing of the room')

  assert.equal(await outcome(1).getByLabel('Work for the agent').inputValue(),
    'Update the decision log with the decision and its reasoning.')
  await page.getByLabel('Channel guidance').fill('My unfinished channel guidance')
  await page.evaluate(() => window.__channelDecisionsFixture.refresh({ topic: 'A refreshed topic' }))
  assert.equal(await page.getByLabel('Channel guidance').inputValue(), 'My unfinished channel guidance')
  // Somebody else saves the policy meanwhile: the editor takes theirs, says so,
  // and the words still waiting here are never sent over it.
  await page.evaluate(() => {
    const fixture = window.__channelDecisionsFixture
    fixture.refresh({ decisionPolicy: { ...fixture.saved().decisionPolicy, instructions: 'Updated by another editor' } })
  })
  const conflict = page.getByRole('alert').filter({ hasText: 'Updated by someone else just now' })
  await conflict.waitFor()
  assert.equal(await conflict.getByRole('button').count(), 0, 'the replaced draft cannot be retried')
  assert.equal(await page.getByLabel('Channel guidance').inputValue(), 'Updated by another editor')
  await page.waitForTimeout(1_200)
  assert.equal(await page.evaluate(() => window.__channelDecisionsFixture.saved().decisionPolicy.instructions),
    'Updated by another editor', 'the unfinished words did not overwrite the other editor')
  // A refused press draws the switch back; pressed again, it saves.
  await page.evaluate(() => window.__channelDecisionsFixture.failNextSave())
  await enable.click()
  await page.getByRole('alert').filter({ hasText: 'The decisions could not be saved.' }).waitFor()
  assert.equal(await enable.isChecked(), true, 'a refused press draws the switch back')
  await saveAndLand(page, enable)
  assert.equal(await enable.isChecked(), false)
  assert.equal(await page.evaluate(() => window.__channelDecisionsFixture.saved().decisionPolicy.enabled), false)
  assert.equal(await page.evaluate(() => window.__channelDecisionsFixture.saved().topic), 'A refreshed topic',
    'saving decisions must not overwrite channel metadata refreshed during editing')

  await chooseSection('Notifications')
  const mute = page.getByRole('switch', { name: 'Mute this conversation' })
  await page.evaluate(() => window.__channelDecisionsFixture.failNextSave())
  await mute.click()
  await page.getByRole('alert').filter({ hasText: 'Notifications could not be changed.' }).waitFor()
  assert.equal(await mute.isChecked(), false)
  await saveAndLand(page, mute)
  await details.getByText('Muted: your devices', { exact: false }).waitFor()
  assert.equal(await mute.isChecked(), true, 'the switch uses the saved value before any directory refresh')
  await saveAndLand(page, mute)
  await details.getByText('You are notified about new messages here.').waitFor()
  assert.equal(await mute.isChecked(), false)

  // General saves its own fields as they change, and a metadata-only save never replaces the policy.
  await chooseSection('General')
  await page.getByLabel('Topic', { exact: true }).fill('A metadata-only edit')
  await leaveAndLand(page, page.getByLabel('Topic', { exact: true }))
  assert.deepEqual(await page.evaluate(() => window.__channelDecisionsFixture.writes.at(-1)),
    { topic: 'A metadata-only edit' }, 'a topic edit sends the topic alone, never the policy')
  const saveGeneral = page.getByRole('button', { name: 'Save', exact: true })
  assert.equal(await saveGeneral.count(), 0, 'General has no Save button')
  // What a visibility choice does is said before it is chosen.
  await page.getByText('Choosing Protected applies at once', { exact: false }).waitFor()
  const retry = page.getByRole('alert').getByRole('button', { name: 'Retry', exact: true })
  const protect = page.getByRole('radio', { name: /^Protected/u })
  const makePublic = page.getByRole('radio', { name: /^Public/u })
  const topic = page.getByLabel('Topic', { exact: true })
  await page.evaluate(() => window.__channelDecisionsFixture.failNextSave())
  await topic.fill('Keep this topic')
  await topic.blur()
  await retry.waitFor()
  await saveAndLand(page, protect)
  await retry.waitFor()
  assert.equal(await topic.inputValue(), 'Keep this topic')
  assert.equal(await page.evaluate(() => window.__channelDecisionsFixture.saved().topic), 'A metadata-only edit')
  await saveAndLand(page, retry)
  await retry.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.__channelDecisionsFixture.writes.at(-1)),
    { topic: 'Keep this topic' }, 'a successful visibility change must not consume the failed topic')
  await saveAndLand(page, makePublic)
  await page.evaluate(() => window.__channelDecisionsFixture.failNextSave())
  await topic.fill('Replace this failed topic')
  await topic.blur()
  await retry.waitFor()
  await topic.fill('A metadata-only edit')
  await leaveAndLand(page, topic)
  assert.equal(await retry.count(), 0, 'correcting the same field retires its old retry')
  await page.evaluate(() => window.__channelDecisionsFixture.failNextSave())
  await protect.click()
  await retry.waitFor()
  assert.equal(await makePublic.isChecked(), true)
  await saveAndLand(page, retry)
  assert.equal(await protect.isChecked(), true)
  assert.deepEqual(await page.evaluate(() => window.__channelDecisionsFixture.writes.at(-1)),
    { visibility: 'protected' }, 'Retry sends only the rejected visibility choice')
  const mandatory = page.getByRole('switch', { name: 'Mandatory admin announcements', exact: true })
  await mandatory.click()
  await page.getByRole('alert').filter({ hasText: 'Mandatory announcements require a public channel.' }).waitFor()
  assert.equal(await mandatory.isChecked(), false)
  assert.equal(await retry.count(), 0, 'retrying the same choice cannot change the visibility requirement')
  await saveAndLand(page, makePublic)

  // The announcement switches save as they are pressed, and send only themselves.
  const readOnly = page.getByRole('switch', { name: 'Read-only for members', exact: true })
  const descriptionField = page.getByLabel('Description', { exact: true })
  const descriptionText = 'Místo pro podklady k rozhodnutím.'
  await page.evaluate(() => window.__channelDecisionsFixture.failNextSave())
  await descriptionField.fill(descriptionText)
  await descriptionField.blur()
  await retry.waitFor()
  await saveAndLand(page, readOnly)
  await retry.waitFor()
  assert.equal(await descriptionField.inputValue(), descriptionText)
  assert.deepEqual(await page.evaluate(() => window.__channelDecisionsFixture.writes.at(-1)),
    { adminOnlyPosting: true }, 'the announcement switch cannot retry a description')
  assert.equal(await page.evaluate(() => window.__channelDecisionsFixture.saved().description), 'Keep useful context.')
  await saveAndLand(page, retry)
  assert.deepEqual(await page.evaluate(() => window.__channelDecisionsFixture.writes.at(-1)),
    { description: descriptionText }, 'retrying the description leaves posting permissions alone')
  await saveAndLand(page, readOnly)
  await retry.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.__channelDecisionsFixture.failNextSave())
  await readOnly.click()
  // The fixture's refusal is no API error, so the form says its own words.
  await page.getByRole('alert').filter({ hasText: 'The channel could not be saved.' }).waitFor()
  assert.equal(await readOnly.getAttribute('aria-checked'), 'false', 'a refused press draws the switch back')
  await page.evaluate(() => window.__channelDecisionsFixture.failNextSave())
  await retry.click()
  await retry.waitFor()
  assert.equal(await readOnly.getAttribute('aria-checked'), 'false', 'a refused retry also rolls back')
  await saveAndLand(page, retry)
  assert.equal(await readOnly.getAttribute('aria-checked'), 'true', 'Retry restores the choice it saved')
  const readOnlySave = await page.evaluate(() => window.__channelDecisionsFixture.writes.at(-1))
  assert.deepEqual(readOnlySave, { adminOnlyPosting: true }, 'a switch sends only its own field')
  await saveAndLand(page, mandatory)
  await protect.click()
  await page.getByRole('alert').filter({ hasText: 'Turn off mandatory announcements' }).waitFor()
  assert.equal(await makePublic.isChecked(), true)
  assert.equal(await retry.count(), 0)
  await saveAndLand(page, mandatory)
  await saveAndLand(page, protect)
  await saveAndLand(page, makePublic)
  await saveAndLand(page, mandatory)
  const announcementSave = await page.evaluate(() => window.__channelDecisionsFixture.saved())
  assert.equal(announcementSave.adminOnlyPosting, true)
  assert.equal(announcementSave.mandatoryAnnouncements, true)
  assert.equal('topic' in (await page.evaluate(() => window.__channelDecisionsFixture.writes.at(-1))), false,
    'announcement settings must not replace metadata')
  await readOnly.scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(screenshots, 'desktop-announcement-settings.png') })

  await open()
  await page.getByLabel('Channel guidance').scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(screenshots, 'desktop-channel-decisions.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  // On a phone Details is the pushed screen, not the sheet: the panel mounts
  // anew in the single layout, and the old one's fields leave the page.
  await page.locator('[data-testid="conversation-details"][data-layout="single"]').waitFor()
  await page.getByLabel('Channel guidance').scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(screenshots, 'phone-channel-decisions.png') })
  assert.ok(await page.getByTestId('conversation-details').evaluate((panel) => panel.scrollWidth <= panel.clientWidth + 1),
    'Details must not overflow horizontally on a phone')
  await outcome(1).getByLabel('Work for the agent').scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(screenshots, 'phone-decision-outcomes.png') })
  await chooseSection('General')
  await mandatory.scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(screenshots, 'phone-announcement-settings.png') })

  // A team admin may set the announcement settings and nothing else of the
  // room: the name stays with those who manage it, and their save carries
  // only what they may change.
  await page.evaluate(() => window.__channelDecisionsFixture.refresh({
    viewerCanManage: false, viewerCanConfigureAnnouncements: true,
  }))
  await page.getByText('Only members of this channel, or an organisation owner or admin, can change it.').waitFor()
  assert.equal(await page.getByRole('textbox', { name: /^Name/u }).isDisabled(), true)
  assert.equal(await readOnly.isEnabled(), true, 'a team admin keeps the announcement settings')
  assert.equal(await saveGeneral.count(), 0, 'with only the switches theirs, there is nothing to Save')
  await saveAndLand(page, readOnly)
  const teamAdminSave = await page.evaluate(() => window.__channelDecisionsFixture.writes.at(-1))
  assert.equal(teamAdminSave.adminOnlyPosting, false)
  assert.equal('label' in teamAdminSave, false)
  assert.equal('topic' in teamAdminSave, false)

  // Somebody who may change nothing reads every setting and the policy, each
  // control disabled, and is told who can change them.
  await page.evaluate(() => window.__channelDecisionsFixture.refresh({
    viewerCanManage: false, viewerCanConfigureAnnouncements: false,
  }))
  await page.getByText('Only an organisation owner or admin, or an owner or admin of this channel’s team, can change these.').waitFor()
  assert.equal(await readOnly.isDisabled(), true)
  assert.equal(await saveGeneral.count(), 0)
  await open()
  await page.getByText('Only members of this channel, or an organisation owner or admin, can change how its agents respond.').waitFor()
  assert.equal(await enable.isDisabled(), true, 'a viewer cannot change the decisions')
  assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).count(), 0)

  // A generated direct room still carries the name from before the agent was renamed.
  await chooseSection('General')
  const beforeNames = await writeCount(page)
  await page.evaluate(() => window.__channelDecisionsFixture.refresh({
    type: 'dm', visibility: 'private', label: 'Old name', slug: null,
  }))
  const expectRoomName = async (name, previous) => {
    await details.getByRole('tabpanel').getByText(name, { exact: true }).waitFor()
    assert.equal(await details.getByText(previous, { exact: true }).count(), 0)
  }
  await expectRoomName('Decision keeper', 'Old name')
  await page.setViewportSize({ width: 1100, height: 900 })
  await page.locator('[data-testid="conversation-details"][data-layout="split"]').waitFor()
  await expectRoomName('Decision keeper', 'Old name')
  assert.equal(await details.getByText('Decision keeper', { exact: true }).count(), 2, 'the header matches General')
  await page.evaluate(() => window.__channelDecisionsFixture.refresh({ label: 'Briefs', slug: 'briefs' }))
  await expectRoomName('Briefs', 'Decision keeper')
  await page.evaluate(() => window.__channelDecisionsFixture.refresh({
    label: 'Working group', slug: null, isGroupDm: true,
  }))
  await expectRoomName('Working group', 'Decision keeper')
  assert.equal(await writeCount(page), beforeNames)
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${ADMIN_URL}/e2e/channel-decisions/index.html`)
    await page.getByRole('button', { name: 'Details', exact: true }).click()
    await topic.waitFor()
    await page.evaluate(() => window.__channelDecisionsFixture.failNextSave())
    await topic.fill('My topic')
    await topic.blur()
    await retry.waitFor()
    await page.evaluate(() => window.__channelDecisionsFixture.refresh({
      visibility: 'protected', topic: 'Their topic', description: 'Their description', adminOnlyPosting: true,
    }))
    await page.getByRole('radio', { name: /^Protected/u, checked: true }).waitFor()
    assert.equal(await descriptionField.inputValue(), 'Their description')
    assert.equal(await readOnly.isChecked(), true)
    assert.equal(await topic.inputValue(), 'My topic')
    assert.equal(await writeCount(page), 0, 'refreshing must not send the draft')
    await saveAndLand(page, makePublic)
    await retry.waitFor()
    await saveAndLand(page, retry)
    assert.deepEqual(await page.evaluate(() => window.__channelDecisionsFixture.writes), [
      { visibility: 'public' }, { topic: 'My topic' },
    ], 'returning to the opening value is a change after a refresh')

    await page.evaluate(() => window.__channelDecisionsFixture.holdNextSave())
    await readOnly.click()
    await page.waitForFunction(() => window.__channelDecisionsFixture.saving())
    await readOnly.click()
    await page.evaluate(() => window.__channelDecisionsFixture.refresh({
      description: 'While saving', visibility: 'protected',
    }))
    await page.getByRole('radio', { name: /^Protected/u, checked: true }).waitFor()
    assert.equal(await descriptionField.inputValue(), 'While saving')
    assert.equal(await readOnly.isChecked(), true)
    await page.evaluate(() => window.__channelDecisionsFixture.releaseSave())
    await page.waitForFunction(() => window.__channelDecisionsFixture.writes.length === 4)
    assert.deepEqual(await page.evaluate(() => window.__channelDecisionsFixture.writes.slice(2)), [
      { adminOnlyPosting: false }, { adminOnlyPosting: true },
    ])
    assert.equal(await readOnly.isChecked(), true, 'keep the second press through the first save')
    assert.equal(await descriptionField.inputValue(), 'While saving')
    assert.equal(await protect.isChecked(), true, 'a delayed save cannot undo a newer revision')
    await chooseSection('How agents respond')
    await checkPolicySaves(page)
    for (const source of ['directory', 'project']) {
      await page.goto(`${ADMIN_URL}/e2e/channel-decisions/index.html?people=${source}`)
      const readError = details.getByText('People could not be loaded.')
      await readError.waitFor()
      const adding = source === 'project'
      const search = details.getByRole('textbox', { name: adding ? 'Find people to add' : 'Search people' })
      if (adding) {
        await details.getByText('Taylor', { exact: true }).waitFor()
        assert.equal(await details.getByText('Retired', { exact: true }).count(), 0)
        assert.equal(await details.getByText(/^Channel reader(?:\s*\(you\))?$/u).count(), 0)
      }
      const name = adding ? 'Sales guest' : 'Channel reader'
      // CurrentUserRow puts "(you)" in a child span separated by a CSS margin.
      const person = adding
        ? details.getByText(name, { exact: true })
        : details.getByText(/^Channel reader\s*\(you\)$/u)
      await search.fill(name)
      const empty = details.getByText(adding ? 'No people are available to add.' : 'Nobody here matches that search.')
      assert.equal(await empty.count(), 0, 'a failed read cannot establish an empty list')
      assert.equal(await person.count(), 0)
      await details.getByRole('button', { name: 'Retry', exact: true }).click()
      await person.waitFor()
      assert.equal(await readError.count(), 0)
      assert.equal(await search.inputValue(), name)
      await search.fill('missing person')
      await empty.waitFor()
      assert.equal(await person.count(), 0)
      assert.equal(await writeCount(page), 0)
    }
  }
  assert.deepEqual(errors, [], 'the settings flow must not throw browser errors')
  console.log(`Channel decision settings passed. Screenshots: ${screenshots}`)
} catch (error) {
  console.error('Channel decisions browser errors:', errors)
  console.error(admin.output())
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
