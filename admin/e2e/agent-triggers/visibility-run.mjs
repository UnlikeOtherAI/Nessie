import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { SHOTS, VIEWPORTS, assertNoSidewaysScroll, openDialog, openPage, posted, settled } from './helpers.mjs'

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
const PRIVATE_HELP = 'Only you see this trigger. It runs as you, so the agent can use the files and connected '
  + 'accounts you can.'
const TEAM_HELP = 'Organisation owners and admins with access to this agent can see this trigger. '
  + 'Automatic runs use the agent’s access in this team. If you press Run now, the run uses your access.'

const choice = (dialog) => dialog.getByRole('radiogroup', { name: 'Who it is for' })
// A type card is one radio laid over its label, so the radio is what takes the press.
const pickType = (dialog, type) => dialog.getByRole('group', { name: 'Trigger type' })
  .locator(`input[type="radio"][value="${type}"]`).check()
const option = (dialog, name) => choice(dialog).getByRole('radio', { name, exact: true })
const assertPicked = async (dialog, name, label) => {
  const other = name === 'Private' ? 'Team-wide' : 'Private'
  assert.equal(await option(dialog, name).getAttribute('aria-checked'), 'true', `${label}: ${name} is picked`)
  assert.equal(await option(dialog, other).getAttribute('aria-checked'), 'false', `${label}: ${other} is not`)
  await dialog.getByText(name === 'Private' ? PRIVATE_HELP : TEAM_HELP, { exact: true }).waitFor()
}
const createTrigger = async (dialog) => {
  await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
}

const create = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { context, dialog, errors, page } = await openDialog(browser, options, 'create')
  await choice(dialog).waitFor()
  await assertPicked(dialog, 'Team-wide', `${name} manual`)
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
  assert.equal(created.path, `/api/agents/${AGENT_ID}/triggers`)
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

  // A saved trigger saves as it changes: picking the other option is the save.
  await teams.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit trigger', exact: true })
  await choice(dialog).waitFor()
  await assertPicked(dialog, 'Team-wide', `${name} saved trigger`)
  await option(dialog, 'Private').click()
  await page.waitForFunction((path) => window.__agentTriggersFixture.posted.some((row) => row.path === path),
    `/api/triggers/${TEAM_TRIGGER}`)
  const save = (await posted(page)).find((row) => row.path === `/api/triggers/${TEAM_TRIGGER}`)
  assert.equal(save.body.visibility, 'private', `${name}: the edit posts the change`)
  assert.equal(save.body.name, 'Deploy finished', `${name}: nothing else about it moved`)
  await assertPicked(dialog, 'Private', `${name} saved trigger after the change`)
  await settled(page)
  await page.screenshot({ path: resolve(SHOTS, `visibility-edit-${width}.png`) })
  await option(dialog, 'Team-wide').click()
  await page.waitForFunction(
    (path) => window.__agentTriggersFixture.posted.filter((row) => row.path === path).length >= 2,
    `/api/triggers/${TEAM_TRIGGER}`,
  )
  const saves = (await posted(page)).filter((row) => row.path === `/api/triggers/${TEAM_TRIGGER}`)
  assert.equal(saves[1].body.visibility, 'team', `${name}: the same editor can restore team-wide visibility`)
  await assertPicked(dialog, 'Team-wide', `${name} saved trigger after restoring team-wide`)
  assert.deepEqual(errors, [], `${name} panel: no page errors`)
  await context.close()
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(SHOTS, { recursive: true })
  for (const viewport of VIEWPORTS) {
    await create(browser, viewport)
    await untouched(browser, viewport)
    await notAsked(browser, viewport, 'pa', 'the Personal Assistant')
    await notAsked(browser, viewport, 'agent&private=1', 'a private agent')
    await panel(browser, viewport)
  }
  console.log(`trigger visibility: ${VIEWPORTS.length} widths passed; screenshots in ${SHOTS}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
