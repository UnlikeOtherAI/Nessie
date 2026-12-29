import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { SHOTS, VIEWPORTS, assertNoSidewaysScroll, headerAction, openDialog, openPage, posted, settled } from './helpers.mjs'

/**
 * Private or team-wide, in the real trigger editor and on a shared agent's
 * Triggers panel (docs/standards/trigger-visibility.md), over the stubbed
 * transport the other agent-trigger journeys use.
 *
 * What it pins:
 * - a shared agent's editor asks "Who it is for": a manual trigger starts
 *   team-wide and a schedule private, each with the sentence that says what
 *   the agent gets; what the person picks stays when they change the type;
 * - the create posts the choice, and posts the default when nobody touched it;
 * - the Personal Assistant's editor and a private agent's editor do not ask;
 * - the panel marks the reader's private trigger among the team's, and not
 *   the team's;
 * - picking the other option in a saved trigger's editor saves it at once.
 *
 * Every state is shot at 1280 and 390 px beside the other agent-trigger shots.
 */

const AGENT_ID = '60000000-0000-4000-8000-000000000001'
const TEAM_TRIGGER = '60000000-0000-4000-8000-000000000801'
const SIGNED_TRIGGER = '60000000-0000-4000-8000-000000000803'
const DONE_TRIGGER = '60000000-0000-4000-8000-000000000804'
const PRIVATE_HELP = 'Only you see this trigger. It runs as you, so the agent can use the files and connected '
  + 'accounts you can.'
const TEAM_HELP = 'Organisation owners and admins with access to this agent can see this trigger. '
  + 'Automatic runs and Run now use the agent’s access in this team.'
const MANUAL_HELP = 'Organisation owners and admins with access to this agent can see this trigger. '
  + 'Run now uses the agent’s access in this team.'

const choice = (dialog) => dialog.getByRole('radiogroup', { name: 'Who it is for' })
// A type card is one radio laid over its label, so the radio is what takes the press.
const pickType = (dialog, type) => dialog.getByRole('group', { name: 'Trigger type' })
  .locator(`input[type="radio"][value="${type}"]`).check()
const option = (dialog, name) => choice(dialog).getByRole('radio', { name, exact: true })
const assertPicked = async (dialog, name, label, teamHelp = TEAM_HELP) => {
  const other = name === 'Private' ? 'Team-wide' : 'Private'
  assert.equal(await option(dialog, name).getAttribute('aria-checked'), 'true', `${label}: ${name} is picked`)
  assert.equal(await option(dialog, other).getAttribute('aria-checked'), 'false', `${label}: ${other} is not`)
  await dialog.getByText(name === 'Private' ? PRIVATE_HELP : teamHelp, { exact: true }).waitFor()
}
const createTrigger = async (dialog) => {
  await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
}

const closeEditor = async (dialog) => {
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
  await dialog.waitFor({ state: 'detached' })
}

const savedEdits = async (page, id, count) => {
  const path = `/api/v1/workflows/triggers/${id}`
  await page.waitForFunction(({ path, count }) => window.__agentTriggersFixture.posted
    .filter(row => row.path === path).length >= count, { path, count })
  return (await posted(page)).filter(row => row.path === path).map(row => row.body)
}

const create = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { context, dialog, errors, page } = await openDialog(browser, options, 'create')
  await choice(dialog).waitFor()
  await assertPicked(dialog, 'Team-wide', `${name} manual`, MANUAL_HELP)
  await page.screenshot({ path: resolve(SHOTS, `visibility-team-default-${width}.png`) })

  await pickType(dialog, 'scheduled')
  await assertPicked(dialog, 'Private', `${name} schedule`)

  // The person's own pick is theirs: changing the type does not take it back.
  await option(dialog, 'Team-wide').click()
  await pickType(dialog, 'webhook')
  await assertPicked(dialog, 'Team-wide', `${name} webhook after picking team-wide`)
  await option(dialog, 'Private').click()
  await assertPicked(dialog, 'Private', `${name} webhook`)
  await dialog.getByLabel('Trigger name').fill('Read my notes when a deploy lands')
  await choice(dialog).scrollIntoViewIfNeeded()
  await settled(page)
  await assertNoSidewaysScroll(page, `${name} create`)
  await page.screenshot({ path: resolve(SHOTS, `visibility-private-webhook-${width}.png`) })
  await createTrigger(dialog)
  const [created] = await posted(page)
  assert.equal(created.path, `/api/v1/workflows/agents/${AGENT_ID}/triggers`)
  assert.equal(created.body.type, 'webhook')
  assert.equal(created.body.visibility, 'private', `${name}: the create posts the choice`)
  assert.deepEqual(errors, [], `${name} create: no page errors`)
  await context.close()
}

const untouched = async (browser, { name, options }) => {
  const { context, dialog, errors, page } = await openDialog(browser, options, 'create')
  await dialog.getByLabel('Trigger name').fill('Run the checklist')
  await createTrigger(dialog)
  const [created] = await posted(page)
  assert.equal(created.body.type, 'manual')
  assert.equal(created.body.visibility, 'team', `${name}: nobody chose, so the default for the type is posted`)
  assert.deepEqual(errors, [], `${name} default: no page errors`)
  await context.close()
}

/** Where the answer is not the person's to give, the editor does not ask and posts nothing. */
const notAsked = async (browser, { name, options }, scenario, label) => {
  const { context, errors, page } = await openPage(browser, options, scenario)
  await page.getByTestId('agent-trigger-create').click()
  const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
  await dialog.getByLabel('Trigger name').waitFor()
  await settled(page)
  assert.equal(await choice(dialog).count(), 0, `${name}: ${label} is not asked who a trigger is for`)
  assert.doesNotMatch(await dialog.innerText(), /Who it is for|Team-wide/, `${name}: ${label} names no choice`)
  assert.deepEqual(errors, [], `${name} ${label}: no page errors`)
  await context.close()
}

const panel = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { context, errors, page } = await openPage(browser, options, 'visibility')
  const rows = page.getByTestId('agent-trigger-row')
  const mine = rows.filter({ hasText: 'My morning brief' })
  const teams = rows.filter({ hasText: 'Deploy finished' })
  await mine.waitFor()
  await mine.getByText('Private', { exact: true }).waitFor()
  assert.equal(await teams.getByText('Private', { exact: true }).count(), 0,
    `${name}: the team's trigger carries no private mark`)
  await settled(page)
  await assertNoSidewaysScroll(page, `${name} panel`)
  await page.screenshot({ path: resolve(SHOTS, `visibility-panel-${width}.png`) })

  await teams.getByRole('link', { name: 'Deploy finished' }).click()
  await page.getByText('Team-wide. Automatic runs and Run now use the agent’s access in this team.', { exact: true }).waitFor()
  await assertNoSidewaysScroll(page, `${name} team trigger detail`)
  await page.reload()
  await teams.waitFor()

  // A saved trigger saves as it changes: picking the other option is the save.
  await teams.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit trigger', exact: true })
  await choice(dialog).waitFor()
  await assertPicked(dialog, 'Team-wide', `${name} saved trigger`)
  const help = dialog.getByText(TEAM_HELP, { exact: true })
  assert.ok(await help.getAttribute('id'))
  assert.equal(await choice(dialog).getAttribute('aria-describedby'), await help.getAttribute('id'))
  assert.equal(await help.getAttribute('aria-live'), 'polite')
  await option(dialog, 'Team-wide').focus()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await option(dialog, 'Private').evaluate(node => node === document.activeElement), true)
  const [save] = await savedEdits(page, TEAM_TRIGGER, 1)
  assert.equal(save.visibility, 'private', `${name}: the edit posts the change`)
  assert.equal(save.enabled, undefined, `${name}: changing visibility leaves trigger health alone`)
  await assertPicked(dialog, 'Private', `${name} saved trigger after the change`)
  const reconnect = dialog.getByTestId('webhook-private-reconnect')
  await reconnect.filter({ hasText: /Create a secret on its page/i }).waitFor()
  await dialog.getByTestId('trigger-webhook-advanced').locator('summary').click()
  assert.equal(await dialog.locator('#trigger-webhook-api-key').count(), 0,
    `${name}: a private webhook's secret is created on its page`)
  await settled(page)
  await page.screenshot({ path: resolve(SHOTS, `visibility-edit-${width}.png`) })
  await option(dialog, 'Team-wide').click()
  const [, restored] = await savedEdits(page, TEAM_TRIGGER, 2)
  assert.equal(restored.visibility, 'team', `${name}: the same editor can restore team-wide visibility`)
  await assertPicked(dialog, 'Team-wide', `${name} saved trigger after restoring team-wide`)
  await reconnect.waitFor({ state: 'detached' })
  await option(dialog, 'Private').click()
  await reconnect.waitFor()
  await closeEditor(dialog)
  await teams.getByText('Private', { exact: true }).waitFor()
  await teams.getByRole('button', { name: 'Edit', exact: true }).click()
  await assertPicked(dialog, 'Private', `${name} reopened trigger`)
  await closeEditor(dialog)
  await teams.getByRole('link', { name: 'Deploy finished' }).click()
  const createSecret = page.getByTestId('webhook-create-secret')
  await createSecret.waitFor()
  assert.equal(await createSecret.innerText(), 'Create a secret')
  assert.equal(await page.getByText('fixture-private-key', { exact: true }).count(), 0)
  await createSecret.click()
  const secret = page.getByRole('dialog', { name: 'Secret' })
  await secret.getByText('ntk_0123456789abcdef0123456789abcdef', { exact: true }).waitFor()
  await secret.getByRole('button', { name: 'Close' }).click()
  await secret.waitFor({ state: 'hidden' })
  assert.equal(await page.getByText('ntk_0123456789abcdef0123456789abcdef', { exact: true }).count(), 0)
  assert.equal(await createSecret.innerText(), 'Regenerate')
  await headerAction(page, 'Delete trigger')
  const confirm = page.getByRole('dialog', { name: 'Delete this trigger?' })
  await confirm.getByRole('button', { name: 'Delete trigger', exact: true }).click()
  await mine.waitFor()
  assert.equal(await teams.count(), 0, `${name}: a deleted private trigger is gone from the list`)
  assert.deepEqual(errors, [], `${name} panel: no page errors`)
  await context.close()
}

const signed = async (browser, { name, options }) => {
  const { context, errors, page } = await openPage(browser, options, 'visibility')
  const row = page.getByTestId('agent-trigger-row').filter({ hasText: 'Signed delivery' })
  await row.getByText('Needs attention', { exact: true }).waitFor()
  await row.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit trigger', exact: true })
  await option(dialog, 'Private').click()
  const secret = dialog.locator('#trigger-private-signing-secret')
  const submit = dialog.getByRole('button', { name: 'Save', exact: true })
  assert.equal(await secret.getAttribute('type'), 'password')
  assert.ok(await submit.isDisabled())
  await settled(page)
  assert.equal((await posted(page)).length, 0, `${name}: choosing Private awaits the replacement secret`)
  await secret.fill('fixture-original-signature')
  await submit.click()
  await dialog.getByRole('alert').filter({ hasText: /different signing secret/i }).waitFor()
  await secret.fill('fixture-replacement-signature')
  await submit.click()
  const [, saved] = await savedEdits(page, SIGNED_TRIGGER, 2)
  assert.equal(saved.visibility, 'private')
  assert.equal(saved.webhookSigningSecret, 'fixture-replacement-signature')
  assert.equal(saved.enabled, undefined)
  await dialog.getByTestId('webhook-private-reconnect').filter({ hasText: /new signing secret/i }).waitFor()
  assert.equal(await dialog.locator('#trigger-webhook-api-key').count(), 0,
    `${name}: signed webhooks have no bearer UI`)
  await closeEditor(dialog)
  await row.getByText('Needs attention', { exact: true }).waitFor()
  await row.getByText('Private', { exact: true }).waitFor()
  assert.deepEqual(errors, [], `${name} signed: no page errors`)
  await context.close()
}

const completed = async (browser, { name, options }) => {
  const { context, errors, page } = await openPage(browser, options, 'visibility')
  const table = page.getByTestId('agent-done-schedules')
  const mine = table.getByRole('row').filter({ hasText: 'Finished private reminder' })
  const team = table.getByRole('row').filter({ hasText: 'Finished team reminder' })
  await mine.getByText('Private', { exact: true }).waitFor()
  await team.waitFor()
  assert.equal(await team.getByText('Private', { exact: true }).count(), 0)
  await mine.getByRole('button', { name: /Finished private reminder/ }).click()
  await page.getByRole('heading', { name: 'Finished private reminder' }).waitFor()
  await headerAction(page, 'Edit')
  const dialog = page.getByRole('dialog', { name: 'Edit trigger', exact: true })
  await option(dialog, 'Team-wide').click()
  const [saved] = await savedEdits(page, DONE_TRIGGER, 1)
  assert.equal(saved.visibility, 'team')
  assert.equal(saved.nextRunAt, undefined, `${name}: a converted one-off stays completed`)
  assert.equal(saved.enabled, undefined)
  await closeEditor(dialog)
  await page.getByText('Done', { exact: true }).waitFor()
  assert.deepEqual(errors, [], `${name} completed: no page errors`)
  await context.close()
}

const untrusted = async (browser, { name, options }) => {
  const { context, dialog, errors, page } = await openDialog(browser, options, 'create')
  await dialog.getByLabel('Trigger name').fill('External intake')
  await pickType(dialog, 'webhook')
  await dialog.locator('#webhook-source').selectOption('untrusted')
  assert.equal(await choice(dialog).count(), 0)
  await dialog.getByLabel('2–8 categories, separated by commas').fill('Research, Events')
  const write = dialog.getByLabel('Create a DeepCRM record for clear input')
  assert.equal(await write.isChecked(), false)
  await write.check()
  await dialog.getByLabel('Object slug').fill('intake')
  await dialog.getByLabel('Title field slug').fill('title')
  await dialog.getByLabel('Category field slug').fill('title')
  await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
  const invalid = dialog.getByText(/Use 2–8 different short categories/).first()
  await invalid.waitFor()
  assert.equal((await posted(page)).length, 0)
  await dialog.getByLabel('Category field slug').fill('category')
  await invalid.waitFor({ state: 'hidden' })
  await dialog.locator('#webhook-source').scrollIntoViewIfNeeded()
  await settled(page)
  await assertNoSidewaysScroll(page, name + ' untrusted intake')
  await page.screenshot({ path: resolve(SHOTS, 'intake-' + options.viewport.width + '.png') })
  await createTrigger(dialog)
  const [created] = await posted(page)
  assert.equal(created.body.visibility, 'private')
  assert.deepEqual(created.body.config, { untrustedInput: { categories: ['Research', 'Events'],
    crm: { objectType: 'intake', titleField: 'title', categoryField: 'category' } } })
  assert.deepEqual(errors, [])
  await context.close()
}

const missingDestination = async (browser, { name, options }) => {
  const { context, errors, page } = await openPage(browser, options, 'visibility&destination=missing')
  try {
    const row = page.getByTestId('agent-trigger-row').filter({ hasText: 'Deploy finished' })
    const edit = row.getByRole('button', { name: 'Edit', exact: true })
    await edit.click()
    const dialog = page.getByRole('dialog', { name: 'Edit trigger', exact: true })
    const channel = dialog.locator('#trigger-channel')
    assert.equal(await channel.locator('option:checked').innerText(), 'Unavailable channel')
    const description = dialog.locator('#trigger-description')
    const reopen = async text => {
      await closeEditor(dialog)
      await row.getByText(text, { exact: true }).waitFor()
      await edit.click()
      assert.equal(await description.inputValue(), text)
    }
    await description.fill('A change to the notes only')
    await description.blur()
    const [notes] = await savedEdits(page, TEAM_TRIGGER, 1)
    assert.equal(notes.description, 'A change to the notes only')
    assert.equal(notes.targetChannelId, undefined, `${name}: editing notes must not move the trigger`)
    await reopen(notes.description)
    assert.equal(await channel.locator('option:checked').innerText(), 'Unavailable channel')
    const engineering = '60000000-0000-4000-8000-000000000002'
    await channel.selectOption(engineering)
    const [, moved] = await savedEdits(page, TEAM_TRIGGER, 2)
    assert.equal(moved.targetChannelId, engineering)
    await description.fill('With a new destination')
    await description.blur()
    const [, , after] = await savedEdits(page, TEAM_TRIGGER, 3)
    assert.equal(after.description, 'With a new destination')
    assert.equal(after.targetChannelId, undefined)
    await reopen(after.description)
    assert.equal(await channel.inputValue(), engineering)
    assert.equal((await savedEdits(page, TEAM_TRIGGER, 3)).length, 3, 'reopening never changes the destination')
    assert.deepEqual(errors, [])
  } finally { await context.close() }
}

const admin = await startAdmin({ reuseExisting: process.env.NESSIE_AGENT_TRIGGERS_REUSE_SERVER === '1' })
const browser = await launchBrowser()
try {
  await mkdir(SHOTS, { recursive: true })
  for (const viewport of VIEWPORTS) {
    await untrusted(browser, viewport)
    await create(browser, viewport)
    await untouched(browser, viewport)
    await notAsked(browser, viewport, 'pa', 'the Personal Assistant')
    await notAsked(browser, viewport, 'agent&private=1', 'a private agent')
    await panel(browser, viewport)
    await missingDestination(browser, viewport)
    await signed(browser, viewport)
    await completed(browser, viewport)
  }
  console.log(`trigger visibility: ${VIEWPORTS.length} widths passed; screenshots in ${SHOTS}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
