import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { inspectedControl } from './observation-turn.mjs'
import { openChatDoorway } from './header-doorway.mjs'

/** Hidden Chat stays busy until its final answer; Help/Chat presentation never changes its host page. */
export const verifyHelpObservation = async ({ page, frame, send, requests, until, directory, width }) => {
  const first = requests.length
  let release, continued = false
  const completion = new Promise((resolve) => { release = resolve })
  await send('Show the page help.', [
    { reply: 'Opening help.', action: { name: 'help_show', arguments: { mode: 'help' } } },
    async (input) => {
      assert.equal(input.page.epoch, requests[first].page.epoch, 'The assistant tab is not a new host page')
      assert.deepEqual(input.result, { name: 'help_show', status: 'dispatched' })
      continued = true
      await completion
      return { reply: 'The page help is open.' }
    },
  ])
  try {
    const help = page.getByRole('tab', { name: 'Help', exact: true })
    await page.waitForFunction(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === 'Help')
    assert.equal(await page.getByRole('tab', { name: 'Chat', exact: true }).getAttribute('aria-selected'), 'false')
    assert.equal(await help.evaluate((tab) => tab === document.activeElement), true)
    await page.getByText('Copy the installation script to the registered site.', { exact: true }).waitFor()
    await until(() => continued, 'The help action did not continue with its original page outcome')
    assert.equal(await frame.getByRole('textbox', { name: 'Message', exact: true }).isVisible(), false)
    await frame.getByRole('button', { name: 'Stop', exact: true, includeHidden: true }).waitFor({ state: 'attached' })
    await page.screenshot({ path: resolve(directory, `global-help-${width}.png`), animations: 'disabled' })
    release()
    // Wait for the original model turn to finish on the same host page.
    await frame.getByText('The page help is open.', { exact: true }).waitFor({ state: 'attached' })
    await frame.getByRole('button', { name: 'Send', exact: true, includeHidden: true }).waitFor({ state: 'attached' })
    await frame.getByRole('button', { name: 'Stop', exact: true, includeHidden: true }).waitFor({ state: 'detached' })
    assert.equal(await frame.getByRole('alert', { includeHidden: true }).count(), 0)
    await frame.getByRole('button', { name: 'Send', exact: true }).waitFor()
    assert.equal(await help.getAttribute('aria-selected'), 'true')
    await page.getByRole('tab', { name: 'Chat', exact: true }).click()
    await frame.getByRole('button', { name: 'Send', exact: true }).waitFor()
    await frame.getByText('The page help is open.', { exact: true }).waitFor()
    await send('Continue in Chat.', [(input) => {
      assert.equal(input.page.epoch, requests[first].page.epoch, 'Returning to Chat must retain the admitted host page')
      return { reply: 'I can help with the current page.' }
    }])
    await frame.getByText('Chat is ready.', { exact: true }).waitFor()
    assert.equal(requests.length - first, 3)
    assert.equal(await frame.getByRole('alert').count(), 0)
  } finally { release() }
}

/** A real content query still retires the old inspection and action result on the same route. */
export const verifyContentQueryObservation = async ({ page, frame, send, requests }) => {
  const first = requests.length
  let oldRef, oldEpoch
  await send('Show the other queue, then continue on that page.', [
    { reply: 'An old-query fact must not enter the next context.', action: { name: 'page_inspect', arguments: {} } },
    (input) => {
      oldRef = inspectedControl(input, 'Draft name')
      oldEpoch = input.page.epoch
      return { reply: '', action: { name: 'page_click', arguments: { ref: inspectedControl(input, 'Show other queue') } } }
    },
    (input) => {
      assert.notEqual(input.page.epoch, oldEpoch)
      assert.equal(input.page.routeTemplate, requests[first].page.routeTemplate)
      assert.equal(input.result, undefined, 'A content query must retire the preceding page action result')
      assert.equal(input.messages.some((message) => message.content.includes('old-query fact')), false)
      return { reply: '', action: { name: 'page_fill', arguments: { fields: [{ ref: oldRef, value: 'Must not be filled' }] } } }
    },
    (input) => {
      assert.equal(input.result?.status, 'failed')
      assert.equal(input.result.error, 'stale_target')
      return { reply: 'The new queue is open and its old control was refused.' }
    },
  ])
  await page.getByTestId('global-queue').filter({ hasText: 'later' }).waitFor()
  await frame.getByText('The new queue is open and its old control was refused.', { exact: true }).waitFor({ state: 'attached' })
  if (!await frame.getByRole('textbox', { name: 'Message', exact: true }).isVisible()) {
    await openChatDoorway(page, { hasHelp: true })
  }
  await frame.getByRole('button', { name: 'Send', exact: true }).waitFor()
  assert.equal(requests.length - first, 4)
  assert.equal(await page.getByTestId('global-draft').innerText(), 'Observed draft')
  assert.equal(await frame.getByRole('alert').count(), 0)
}
