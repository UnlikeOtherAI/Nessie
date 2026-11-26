import assert from 'node:assert/strict'
import { resolve } from 'node:path'

/** Real protected-frame presentation; upstream responses are controlled by the existing fixture. */
export const verifyChatPresentation = async ({ page, frame, width, directory, send, requests, queue,
  waitForPending, release }) => {
  const field = frame.getByRole('textbox', { name: 'Message', exact: true })
  const log = frame.getByRole('log')
  const screenshot = (state) => page.screenshot({
    path: resolve(directory, `chat-${state}-${width}.png`), animations: 'disabled',
  })
  await screenshot('empty')
  assert.equal(await frame.getByRole('button', { name: 'Send', exact: true }).isEnabled(), false)
  await field.fill('Help me use this page.')
  await field.press('Shift+Enter')
  await field.press('End')
  await field.press('x')
  assert.equal(await field.inputValue(), 'Help me use this page.\nx')
  await field.fill('Help me use this page.')
  const first = requests.length
  queue.push({ reply: 'You can prepare a draft here. Choose a name and queue, then review it.' })
  await field.press('Enter')
  await frame.getByText('You can prepare a draft here. Choose a name and queue, then review it.', { exact: true }).waitFor()
  assert.equal(requests.length - first, 1, 'Enter must submit exactly one turn')
  assert.equal(await field.inputValue(), '')
  assert.equal(await frame.locator('[data-site-agent-message="user"]').count(), 1)
  const bubbles = await frame.evaluate(() => {
    const user = document.querySelector('[data-site-agent-message="user"] > [data-site-agent-message-body]')
    const assistant = document.querySelector('[data-site-agent-message="assistant"] > [data-site-agent-message-body]')
    return { user: getComputedStyle(user).backgroundColor, assistant: getComputedStyle(assistant).backgroundColor,
      userRadius: parseFloat(getComputedStyle(user).borderTopLeftRadius),
      assistantRadius: parseFloat(getComputedStyle(assistant).borderTopRightRadius) }
  })
  assert.notEqual(bubbles.user, bubbles.assistant, 'the speakers must have different bubble treatments')
  assert.ok(bubbles.userRadius > 8 && bubbles.assistantRadius > 8)
  await screenshot('conversation')
  for (let step = 1; step <= 5; step += 1) {
    const reply = `Step ${step}: inspect the visible controls before changing anything. `
      + 'Open an item to see its details, and use Edit when you want to change it. '.repeat(4)
    await send(`Explain step ${step}.`, [{ reply }])
    await frame.getByText(reply, { exact: true }).waitFor()
  }
  assert.equal(await log.evaluate((node) => node.scrollHeight > node.clientHeight), true)
  await send('What happens next?', [{ reply: 'The page is ready. You can choose a visible item to continue.', defer: true }])
  await waitForPending()
  await frame.getByRole('button', { name: 'Stop', exact: true }).waitFor()
  await screenshot('pending')
  await field.fill('I am preparing my next question.')
  const whileBusy = requests.length
  await field.press('Enter')
  assert.equal(requests.length, whileBusy, 'typing during a turn must not start a second turn')
  await log.hover()
  await page.mouse.wheel(0, -100000)
  await frame.waitForFunction(() => document.querySelector('[role="log"]').scrollTop < 20)
  await release()
  await frame.getByRole('button', { name: 'Latest messages', exact: true }).waitFor()
  assert.ok(await log.evaluate((node) => node.scrollTop < 20), 'the new reply must preserve the passage being read')
  await screenshot('reading-history')
  await frame.getByRole('button', { name: 'Latest messages', exact: true }).click()
  await frame.getByText('The page is ready. You can choose a visible item to continue.', { exact: true }).waitFor()
  assert.equal(await log.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop < 4), true)
  await field.fill('')
  await send('Show a recoverable failed step.', [{ reply: 123 }])
  await frame.getByRole('alert').waitFor()
  await screenshot('error')
  await send('Try helping me again.', [{ reply: 'I can help. Which visible item would you like to open?' }])
  await frame.getByText('I can help. Which visible item would you like to open?', { exact: true }).waitFor()
  assert.equal(await frame.getByRole('alert').count(), 0)
  const geometry = await frame.evaluate(() => {
    const field = document.querySelector('textarea').getBoundingClientRect()
    const button = document.querySelector('button[type="submit"]').getBoundingClientRect()
    return { overflow: document.documentElement.scrollWidth > innerWidth, fieldHeight: field.height,
      fieldBottom: field.bottom, buttonBottom: button.bottom, buttonHeight: button.height, height: innerHeight,
      coarsePointer: matchMedia('(pointer: coarse)').matches }
  })
  assert.equal(geometry.overflow, false)
  assert.ok(geometry.fieldHeight >= 44 && geometry.fieldBottom <= geometry.height)
  // The shared admin-button owns 36px fine-pointer density and 44px coarse
  // targets (design-system.md's coarse-pointer control contract); the chat keeps it.
  assert.ok(geometry.buttonHeight >= (geometry.coarsePointer ? 44 : 36)
    && geometry.buttonBottom <= geometry.height)
  await screenshot('recovered')
}
