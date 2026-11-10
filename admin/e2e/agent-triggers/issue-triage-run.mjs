import assert from 'node:assert/strict'

import { assertNoSidewaysScroll, openDialog, openPage, posted, settled, shot } from './helpers.mjs'

const PROJECT = '60000000-0000-4000-8000-000000000011'
const SOURCE = '60000000-0000-4000-8000-000000000091'
const INSTRUCTIONS = 'Label bugs and feature requests, set priority, and close genuine duplicates with a link. Leave uncertain duplicates open.'

export const issueTriageForm = async (browser, { name, options }) => {
  const width = options.viewport.width
  for (const empty of [true, false]) {
    const { context, dialog, errors, page } = await openDialog(browser, options, `issue-triage${empty ? '&empty=1' : ''}`)
    await dialog.getByText('Event', { exact: true }).click()
    await dialog.locator('#trigger-internal-event').selectOption('board.issue_arrived')
    await dialog.locator('#issue-arrival-project').selectOption(PROJECT)
    const source = dialog.locator('#issue-arrival-source')
    await source.waitFor()
    if (empty) {
      await settled(page)
      assert.equal(await source.locator('option').count(), 1)
      assert.equal(await dialog.getByRole('button', { name: 'Create trigger', exact: true }).isDisabled(), true)
      const boardLink = dialog.getByRole('link', { name: 'Open project board in a new tab', exact: true })
      assert.equal(await boardLink.getAttribute('href'), `/projects/${PROJECT}/board`)
      assert.equal(await boardLink.getAttribute('target'), '_blank')
    } else {
      await source.selectOption(SOURCE)
      await dialog.locator('#issue-arrival-instructions').fill(INSTRUCTIONS)
      await dialog.getByLabel('Trigger name').fill('Triage new Kelpie issues')
    }
    await source.scrollIntoViewIfNeeded()
    await settled(page)
    await assertNoSidewaysScroll(page, `${name} issue triage`)
    await page.screenshot({ path: shot(empty ? 'issue-triage-empty' : 'issue-triage-configured', width) })
    if (!empty) {
      await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      const [created] = await posted(page)
      assert.deepEqual(created.body.config, { event: 'board.issue_arrived', projectId: PROJECT,
        sourceId: SOURCE, instructions: { general: INSTRUCTIONS } })
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  const detail = await openPage(browser, options, 'issue-triage-detail')
  await detail.page.getByText('UnlikeOtherAI/kelpie', { exact: true }).waitFor()
  await detail.page.getByText('One thread per issue', { exact: true }).waitFor()
  await detail.page.getByText(INSTRUCTIONS, { exact: true }).waitFor()
  await settled(detail.page)
  await assertNoSidewaysScroll(detail.page, `${name} issue triage detail`)
  await detail.page.screenshot({ fullPage: true, path: shot('issue-triage-detail', width) })
  assert.deepEqual(detail.errors, [])
  await detail.context.close()
}
