import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { SHOTS, VIEWPORTS, openPage, settled, posted, assertNoSidewaysScroll } from './helpers.mjs'

const HOME = '60000000-0000-4000-8000-000000000060'
const PROJECT = '60000000-0000-4000-8000-000000000011'
const BOARD = '60000000-0000-4000-8000-000000000012'
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(SHOTS, { recursive: true })
  for (const { name, options } of VIEWPORTS) {
    const { context, errors, page } = await openPage(browser, options, 'agent&private=1')
    try {
      await page.getByTestId('agent-trigger-create').click()
      const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
      await dialog.getByText('Ticket change', { exact: true }).click()
      assert.equal(await dialog.locator('#trigger-channel').inputValue(), HOME)
      await dialog.locator('#ticket-trigger-project').selectOption(PROJECT)
      await dialog.locator('#ticket-trigger-board option[value="' + BOARD + '"]').waitFor({ state: 'attached' })
      assert.equal(await dialog.locator('#ticket-trigger-board').inputValue(), BOARD)
      await dialog.getByLabel('Trigger name').fill('Private assigned ticket work')
      await dialog.locator('#ticket-instructions-general').fill('Work privately on the assigned ticket.')
      await settled(page)
      await assertNoSidewaysScroll(page, name)
      await page.screenshot({ path: resolve(SHOTS, `private-ticket-schedule-${options.viewport.width}.png`) })
      await dialog.locator('#ticket-trigger-project').scrollIntoViewIfNeeded()
      await settled(page)
      await page.screenshot({ path: resolve(SHOTS, `private-ticket-target-${options.viewport.width}.png`) })
      await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
      await page.waitForFunction(() => window.__agentTriggersFixture.posted.some(row => row.body.type === 'ticket_changed'))
      const create = (await posted(page)).find(row => row.body.type === 'ticket_changed')
      assert.equal(create.body.targetChannelId, HOME)
      assert.equal(create.body.config.boardId, BOARD)
      assert.equal(create.body.config.onAssignment, true)
      assert.ok(!create.body.config.pickup)
      assert.ok(!('projectId' in create.body.config))
      assert.deepEqual(errors, [])
      console.log(`${name}: private Schedule assignment target and typed create passed`)
    } finally { await context.close() }
  }
} finally { await browser.close(); await stopProcess(admin) }
