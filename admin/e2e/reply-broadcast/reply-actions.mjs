import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const replyId = '10000000-0000-4000-8000-000000000008'

const checkLateReceipt = async (page, surface) => {
  await page.goto(`${ADMIN_URL}/e2e/reply-broadcast/index.html?surface=${surface}&delivery=handoff`)
  const editor = page.locator('[contenteditable="true"]').first()
  const copy = page.getByRole('checkbox', { name: /Also send to/i })
  await copy.press('Space')
  await editor.fill('First reply.')
  await editor.press('Enter')
  await page.waitForFunction(() => window.__replyBroadcast.requests.length === 1)
  assert.equal(await page.evaluate(() => window.__replyBroadcast.requests[0].alsoSendToChannel), true)

  // Another view of this thread sees the server row before the POST answers.
  await page.evaluate(() => window.__replyBroadcast.switchSurface())
  await page.getByRole('heading', { name: surface === 'inbox' ? '#design' : 'Threads', exact: true }).waitFor()
  await copy.waitFor()
  await page.evaluate(() => window.__replyBroadcast.refreshHistory())
  await page.locator('[data-message-id="10000000-0000-4000-8000-000000000010"]').first().waitFor()
  await page.waitForFunction(() => document.querySelector('input[type="checkbox"]')?.disabled === false)
  assert.equal(await copy.isChecked(), false)
  const next = 'Save this for the next review.'
  await copy.press('Space')
  await editor.fill(next)
  await page.waitForFunction(text => Object.entries(localStorage).some(([key, value]) =>
    key.includes(':draft:reply:') && JSON.parse(value).text === text && JSON.parse(value).alsoSendToChannel), next)
  await page.evaluate(() => window.__replyBroadcast.release())
  await page.waitForFunction(() => !window.__replyBroadcast.posting)
  assert.equal(await page.evaluate(() => window.__replyBroadcast.requests.length), 1)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(text => document.querySelector('[contenteditable="true"]')?.innerText.includes(text), next)
  assert.equal(await copy.isChecked(), true, 'the first response cannot erase the next draft or its audience')
  assert.equal(await copy.isEnabled(), true)
}

export const checkReplyActions = async (page, surface, width) => {
  const open = scenario => page.goto(
    `${ADMIN_URL}/e2e/reply-broadcast/index.html?surface=${surface}&scenario=${scenario}`,
    { waitUntil: 'domcontentloaded' },
  )
  const reply = page.locator(`[data-message-id="${replyId}"]`)
  const copy = page.getByRole('checkbox', { name: /Also send to/i })
  const lockAndRestore = async () => {
    await page.evaluate(() => window.__replyBroadcast.setCanPost(false))
    await page.getByText('Only administrators can reply in this read-only channel.', { exact: true }).waitFor()
    await copy.waitFor({ state: 'detached' })
    await page.evaluate(() => window.__replyBroadcast.setCanPost(true))
    await copy.waitFor()
  }
  for (const scenario of ['root-error', 'replies-error']) {
    await open(scenario)
    await page.getByRole('alert').filter({ hasText: 'This thread could not be loaded' }).waitFor()
    assert.equal(await copy.count(), 0)
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await reply.waitFor()
    await copy.waitFor()
    assert.deepEqual(await page.evaluate(() => window.__replyBroadcast.reads),
      scenario === 'root-error' ? { root: 2, replies: 1 } : { root: 1, replies: 2 })
  }
  if (width === 1280) {
    const act = async name => {
      await reply.focus()
      await reply.press('Shift+F10')
      await reply.getByRole('button', { name, exact: true }).click()
    }
    await act('Edit message')
    await reply.getByRole('textbox').fill('Reviewed from the thread.')
    await reply.getByRole('button', { name: 'Save', exact: true }).click()
    await reply.getByRole('textbox').waitFor({ state: 'detached' })
    await reply.getByText('Reviewed from the thread.', { exact: true }).waitFor()
    const dialog = page.getByRole('dialog', { name: 'Delete this message?' })
    await act('Delete message')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate(() => window.__replyBroadcast.deletions), [])
    await act('Edit message')
    await reply.getByRole('textbox').fill('Discard this pending change.')
    await lockAndRestore()
    assert.equal(await reply.getByRole('textbox').count(), 0)
    await reply.getByText('Reviewed from the thread.', { exact: true }).waitFor()
    await act('Delete message')
    await dialog.waitFor()
    await lockAndRestore()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate(() => window.__replyBroadcast.deletions), [])
    await act('Delete message')
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await reply.waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate(() => window.__replyBroadcast.deletions), [replyId])
  }
  await open('access')
  const editor = page.locator('[contenteditable="true"]').first()
  await copy.press('Space')
  await editor.fill('Review this section.')
  await editor.evaluate(element => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'More context. '.repeat(320))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  })
  const sendFile = page.getByRole('button', { name: 'Send as file', exact: true })
  await sendFile.waitFor()
  await lockAndRestore()
  assert.equal(await sendFile.count(), 0)
  assert.equal(await copy.isChecked(), true)
  assert.ok((await editor.innerText()).includes('Review this section.'))
  await editor.fill('@Morgan Example Please check.')
  await editor.press('Enter')
  await page.waitForFunction(() => window.__replyBroadcast.checkingAudience)
  await lockAndRestore()
  await page.evaluate(() => window.__replyBroadcast.releaseAudience())
  await page.waitForFunction(() => !window.__replyBroadcast.checkingAudience)
  assert.equal(await copy.isEnabled(), true)
  assert.equal(await copy.isChecked(), true)
  assert.equal(await page.evaluate(() => window.__replyBroadcast.requests.length), 0)
  await copy.press('Space')
  await editor.fill('')
  for (const [scenario, notice] of [
    ['read-only', 'Only administrators can reply in this read-only channel.'],
    ['deleted', 'You can’t reply to a deleted message.'],
    ['announcement', 'Confirm this announcement above. Replies are turned off.'],
    ['nested', 'Conversation unavailable'],
  ]) {
    await open(scenario)
    await page.getByText(notice, { exact: true }).waitFor()
    await reply.waitFor()
    assert.equal(await copy.count(), 0)
    assert.equal(await page.locator('[contenteditable="true"]').count(), 0)
    if (scenario === 'announcement') {
      const status = page.getByRole('region', { name: 'Confirmation status' })
      await page.getByRole('button', { name: 'View confirmations' }).click()
      await status.getByRole('heading', { name: 'Acknowledged (1)' }).waitFor()
      await status.getByText('Morgan Example', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Hide confirmations' }).click()
      await status.waitFor({ state: 'detached' })
      await reply.waitFor()
    }
  }
  const back = page.getByRole('button', { name: 'Back to channel', exact: true })
  if (surface === 'panel') {
    await back.click()
    await page.getByRole('heading', { name: 'Design channel' }).waitFor()
  } else {
    await open('ticket-reader')
    await page.getByTestId('work-thread-read-only').waitFor()
    await reply.waitFor()
    assert.equal(await copy.count(), 0)
    assert.equal(await page.locator('[contenteditable="true"]').count(), 0)
    assert.equal(await page.evaluate(() => window.__replyBroadcast.ticketReads.length), 1)
    await open('ticket-retry')
    await page.getByRole('alert').filter({ hasText: 'This thread could not be loaded' }).waitFor()
    assert.equal(await copy.count(), 0)
    assert.deepEqual(await page.evaluate(() => window.__replyBroadcast.reads), { root: 0, replies: 0 })
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await reply.waitFor()
    await copy.waitFor()
    assert.equal(await copy.isEnabled(), true)
    assert.equal(await page.evaluate(() => window.__replyBroadcast.ticketReads.length), 2)
    await open('earlier')
    const more = page.getByRole('button', { name: 'Open 1 earlier reply' })
    await more.waitFor()
    assert.equal(await reply.count(), 0)
    await more.click()
    await reply.waitFor()
    await back.click()
    await page.getByRole('heading', { name: 'Review plan conversation' }).waitFor()
    await open('earlier')
    await page.getByRole('button', { name: 'Open thread', exact: true }).click()
    await page.getByRole('heading', { name: 'Review plan conversation' }).waitFor()
  }
  await checkLateReceipt(page, surface)
}
