import assert from 'node:assert/strict'
import { resolve } from 'node:path'

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`

export const verifyMentionAlerts = async (page, width, screenshots) => {
  if (await page.getByRole('button', { name: 'Back to channel', exact: true }).count()) {
    await page.getByRole('button', { name: 'Back to channel', exact: true }).last().click()
  }
  const alerts = page.getByTestId('mention-alerts').getByRole('button')
  assert.match(await alerts.first().innerText(), /Morning Joke mentioned you in random/)
  await page.evaluate(() => window.__mentionFailOlder(true))
  await alerts.first().click({ position: { x: 20, y: 10 } })
  const panel = page.getByTestId('thread-panel-replies')
  await page.getByText('Could not load this message. Open the alert to try again.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Back to channel', exact: true }).last().click()
  if (width === 390) await panel.waitFor({ state: 'detached' })
  await page.evaluate(() => window.__mentionFailOlder(false))
  await alerts.first().click({ position: { x: 20, y: 10 } })
  const target = panel.locator(`[data-message-id="${id('31')}"]`)
  const highlighted = panel.locator(`[data-message-id="${id('31')}"].admin-msg-highlight`)
  await highlighted.waitFor()
  const reads = await page.evaluate(() => window.__mentionHistoryReads)
  assert.equal(reads.filter((path) => path.includes('before=')).length, 2, 'retries the failed older reply page')
  await page.waitForFunction((messageId) => {
    const viewport = document.querySelector('[data-testid="thread-panel-replies"]')
    const element = viewport?.querySelector(`[data-message-id="${messageId}"]`)
    if (!element) return false
    const box = element.getBoundingClientRect()
    const bounds = viewport.getBoundingClientRect()
    return box.bottom > bounds.top && box.top < bounds.bottom
  }, id('31'))
  assert.equal(await page.getByTestId('background-root').evaluate((element) =>
    element.classList.contains('admin-msg-highlight')), false, 'background feed is untouched')
  await page.screenshot({ path: resolve(screenshots, `mention-reply-${width}.png`) })
  await highlighted.waitFor({ state: 'detached', timeout: 8000 })

  if (width === 1280) {
    // Collapse the target's date, then follow the same alert in the same pane.
    await panel.getByRole('button', { name: /^(Yesterday|10 Oct 2026)$/ }).click()
    assert.equal(await target.count(), 0)
    await alerts.first().click({ position: { x: 20, y: 10 } })
    await highlighted.waitFor()
    assert.equal(await page.evaluate(() => window.__mentionHistoryReads.length), reads.length, 'reuses loaded history')
  }
  await page.getByRole('button', { name: 'Back to channel', exact: true }).last().click()
  await alerts.nth(1).click({ position: { x: 20, y: 10 } })
  await panel.locator(`[data-message-id="${id('30')}"].admin-msg-highlight`).waitFor()
  assert.equal(await page.getByTestId('background-root').evaluate((element) =>
    element.classList.contains('admin-msg-highlight')), false, 'duplicate root cannot steal the highlight')
  await page.screenshot({ path: resolve(screenshots, `mention-root-${width}.png`) })
  if (width === 1280) {
    for (let repeat = 0; repeat < 5; repeat += 1) {
      await page.getByRole('button', { name: 'Back to channel', exact: true }).last().click()
      await alerts.nth(1).click({ position: { x: 20, y: 10 } })
      await panel.locator(`[data-message-id="${id('30')}"].admin-msg-highlight`).waitFor()
    }
  }
  await page.getByRole('button', { name: 'Back to channel', exact: true }).last().click()
  if (width === 390) await panel.waitFor({ state: 'detached' })
  await alerts.nth(2).click({ position: { x: 20, y: 10 } })
  await page.getByText('This message is no longer available to you.', { exact: true }).waitFor()
  assert.equal(await panel.locator('.admin-msg-highlight').count(), 0, 'missing target never highlights another message')
  console.log(`PASS mention alerts ${width}: named actor, paged exact reply, repeated arrival, scoped root highlight`)
}
