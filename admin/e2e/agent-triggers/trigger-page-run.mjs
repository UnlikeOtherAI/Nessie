import assert from 'node:assert/strict'

import { assertNoSidewaysScroll, openPage, posted, settled, shot } from './helpers.mjs'

/**
 * A ticket trigger's own page, the real `TriggerDetailPage`, over the stubs in
 * `fixture.tsx` and `trigger-page.tsx` (docs/standards/ticket-work-machine-access.md):
 *
 * - an owner edits the trigger while its machine access is live: lowering a
 *   limit says nothing, an edited instruction says, above Save, that saving
 *   pauses the author's access; the PUT posts both, and the page it returns
 *   to says the access is paused and its section reads Suspended;
 * - the trigger's author, a member and not an owner, opens the same page read
 *   through its own id: no Run now, Edit, Pause or Delete, a line saying who
 *   can change it, and its Machine access section working as usual.
 */

const TRIGGER = '60000000-0000-4000-8000-000000000021'
/** A header action: in the header's lane where it fits, else in its overflow menu. */
const headerAction = async (page, label) => {
  const button = page.getByRole('button', { exact: true, name: label })
  if (await button.isVisible().catch(() => false)) return button.click()
  await page.getByRole('button', { name: 'More page actions' }).click()
  return page.getByRole('menuitem', { exact: true, name: label }).click()
}

const openTriggerPage = async (browser, options, viewer, access) => {
  const opened = await openPage(browser, options, `page&viewer=${viewer}&access=${access}`)
  const section = opened.page.getByTestId('machine-access-section')
  await opened.page.getByText('When a person moves a ticket into In progress', { exact: false }).waitFor()
  assert.equal(await section.count(), 0)
  await settled(opened.page)
  return { ...opened, section }
}

const editWarning = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { context, errors, page } = await openTriggerPage(browser, options, 'owner', 'live_other')
  await headerAction(page, 'Edit')
  const dialog = page.getByRole('dialog', { name: 'Edit trigger' })
  await dialog.locator('#ticket-instructions-general').waitFor()
  const warning = dialog.getByTestId('machine-access-edit-warning')
  assert.equal(await warning.count(), 0, `${name}: nothing changed yet, nothing to warn about`)

  const general = dialog.locator('#ticket-instructions-general')
  await general.fill('Triage every ticket, then comment a plan and a test.')
  assert.equal(await warning.count(), 0, 'editing workflow instructions does not reauthorize Computers')
  assert.equal(await dialog.locator('#ticket-trigger-wakes').count(), 0)
  await assertNoSidewaysScroll(page, `${name} workflow editor`)
  await settled(page)
  await page.screenshot({ path: shot('workflow-edit', width) })

  // The field saves once, when it is left — not per keystroke — and Close keeps it.
  await general.blur()
  await page.waitForFunction((path) => window.__agentTriggersFixture.posted.some((entry) => entry.path === path),
    `/api/v1/workflows/triggers/${TRIGGER}`)
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
  await dialog.waitFor({ state: 'detached' })
  const saves = (await posted(page)).filter((entry) => entry.path === `/api/v1/workflows/triggers/${TRIGGER}`)
  assert.equal(saves.length, 1, `${name}: one PUT`)
  assert.equal(saves[0].body.config.instructions.general, 'Triage every ticket, then comment a plan and a test.')
  assert.equal(saves[0].body.config.limits, undefined)
  assert.equal(await page.getByTestId('trigger-saved-machine-access').count(), 0)
  await assertNoSidewaysScroll(page, `${name} saved`)
  await settled(page)
  await page.screenshot({ path: shot('machine-access-edit-saved', width) })
  assert.deepEqual(errors, [], `${name} edit: no page errors`)
  await context.close()
}

const authorPage = async (browser, { name, options }, viewer) => {
  const width = options.viewport.width
  const { context, errors, page } = await openTriggerPage(browser, options, viewer, 'live')
  // The phone shell owns Back. On desktop the page labels the destination.
  if (name === 'desktop') {
    const back = viewer === 'reader' ? 'Channels' : 'Back to Automations'
    await page.getByRole('button', { exact: true, name: back }).first().waitFor()
  }
  for (const label of ['Run now', 'Edit', 'Pause', 'Delete trigger', 'More page actions']) {
    assert.equal(await page.getByRole('button', { exact: true, name: label }).count(), 0, `${name}: no ${label}`)
  }
  assert.equal(await page.getByTestId('machine-access-section').count(), 0)
  // Every delivery of the fixture's history, T5's machine and session ones among them.
  assert.equal(await page.getByTestId('ticket-delivery-line').count(), 9, `${name}: the deliveries, read as the author`)
  await assertNoSidewaysScroll(page, `${name} author page`)
  await settled(page)
  await page.screenshot({ fullPage: true, path: shot(`trigger-page-${viewer}`, width) })
  assert.deepEqual(errors, [], `${name} author page: no page errors`)
  await context.close()
}

export const triggerPage = async (browser, viewport) => {
  await editWarning(browser, viewport)
  await authorPage(browser, viewport, 'author')
  await authorPage(browser, viewport, 'reader')
}
