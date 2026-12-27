import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkReplyActions } from './reply-actions.mjs'

const evidence = process.env.REPLY_BROADCAST_EVIDENCE_DIR
assert.ok(evidence, 'Set REPLY_BROADCAST_EVIDENCE_DIR outside the checkout')
assert.ok(isAbsolute(evidence), 'Evidence directory must be absolute')
assert.ok(relative(REPO_ROOT, resolve(evidence)).startsWith('..'), 'Evidence must live outside the checkout')
const reactionsOnly = process.argv.includes('--reactions-only')
const phase = process.env.REPLY_BROADCAST_PHASE ?? 'after'
const admin = await startAdmin({ reuseExisting: process.env.REPLY_BROADCAST_REUSE === '1' })
const browser = await launchBrowser()
const errors = []
try {
  await mkdir(evidence, { recursive: true })
  for (const width of [1280, 390]) for (const surface of reactionsOnly ? ['panel'] : ['inbox', 'panel']) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390 })
    const page = await context.newPage()
    await page.clock.setFixedTime(new Date('2026-10-23T10:00:00Z'))
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/reply-broadcast/index.html?surface=${surface}`, {
      waitUntil: 'domcontentloaded', timeout: 120_000,
    })
    const checkbox = page.getByRole('checkbox', { name: /Also send to/i })
    await checkbox.waitFor({ timeout: 120_000 })
    assert.equal(await checkbox.isChecked(), false)
    assert.equal(await checkbox.isEnabled(), true)
    const shot = async state => page.screenshot({
      path: resolve(evidence, `${phase}-${surface}-${width}-${state}.png`), fullPage: true, animations: 'disabled', caret: 'hide',
    })
    if (reactionsOnly) {
      for (const [target, suffix] of [['root', '7'], ['reply', '8']]) {
        const row = page.locator(`[data-message-id="10000000-0000-4000-8000-00000000000${suffix}"]`)
        await row.focus()
        await row.press('Shift+F10')
        await row.getByRole('button', { name: 'Add emoji reaction', exact: true }).click()
        await page.getByPlaceholder('Search emoji').fill('grinning face')
        await page.locator('button[data-unified="1f600"]').first().press('Enter')
        await page.waitForFunction(messageId => window.__replyBroadcast.reactionRequests.some(entry =>
          entry.messageId === messageId && entry.emoji === '😀'), await row.getAttribute('data-message-id'))
        const pill = row.locator('.reaction-pill')
        if (phase === 'before') {
          await page.waitForTimeout(750)
          assert.equal(await pill.count(), 0, 'base leaves the panel stale after a successful reaction')
          await shot(`${target}-missing`)
        } else {
          await pill.waitFor()
          assert.equal(await pill.getAttribute('aria-pressed'), 'true')
          assert.equal((await pill.innerText()).trim(), '😀')
          await shot(`${target}-added`)
          await pill.click()
          await pill.waitFor({ state: 'detached' })
          await shot(`${target}-removed`)
        }
      }
      await context.close()
      continue
    }
    await shot('unchecked')
    await checkbox.focus()
    await page.keyboard.press('Space')
    assert.equal(await checkbox.isChecked(), true, 'native checkbox supports keyboard activation')
    await shot('checked')
    const editor = page.locator('[contenteditable="true"]').first()
    await editor.fill('Ready to review the shared controls.')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.__replyBroadcast.requests.length === 1)
    const first = await page.evaluate(() => window.__replyBroadcast.requests[0])
    assert.equal(first.alsoSendToChannel, true)
    assert.ok(first.rootMessageId, 'reply keeps its root routing')
    await page.waitForFunction(() => document.querySelector('input[type="checkbox"]').disabled)
    await shot('pending')
    await page.evaluate(() => window.__replyBroadcast.fail())
    await page.getByRole('alert').first().waitFor()
    assert.equal(await checkbox.isDisabled(), true, 'unknown send result freezes broadcast choice')
    assert.equal(await checkbox.isChecked(), true)
    await shot('unresolved')
    // Another reply by the same person, at the same time and without our key, is not a receipt.
    const original = page.url()
    await page.goto(original + '&scenario=similar', { waitUntil: 'domcontentloaded' })
    await page.locator('[data-message-id="10000000-0000-4000-8000-000000000041"]').first().waitFor()
    await page.getByRole('button', { name: /Retry send/i }).waitFor()
    assert.equal(await checkbox.isChecked(), true)
    assert.equal(await checkbox.isDisabled(), true)
    await page.goto(original, { waitUntil: 'domcontentloaded' })
    await checkbox.waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: /Retry send/i }).waitFor()
    assert.equal(await checkbox.isChecked(), true, 'reload must show the same audience the retry will use')
    assert.equal(await checkbox.isDisabled(), true)
    // Retry preserves the original extras and idempotency key. The control
    // unlocks only after a definitive successful response.
    await page.getByRole('button', { name: /Retry send/i }).click()
    await page.waitForFunction(() => window.__replyBroadcast.requests.length === 1)
    const second = await page.evaluate(() => window.__replyBroadcast.requests[0])
    assert.equal(second.clientMessageId, first.clientMessageId)
    assert.equal(second.alsoSendToChannel, true)
    await page.evaluate(() => window.__replyBroadcast.release())
    await page.waitForFunction(() => !document.querySelector('input[type="checkbox"]').disabled)
    assert.equal(await checkbox.isChecked(), false, 'the next reply starts in the thread alone')
    await editor.fill('Keep this reply in the thread.')
    await editor.press('Enter')
    await page.waitForFunction(() => window.__replyBroadcast.requests.length === 2)
    assert.equal(await page.evaluate(() => window.__replyBroadcast.requests[1].alsoSendToChannel), false)
    await page.evaluate(() => window.__replyBroadcast.release())
    await page.waitForFunction(() => !document.querySelector('input[type="checkbox"]').disabled)
    await shot('sent')
    if (phase === 'after') await checkReplyActions(page, surface, width)
    await context.close()
  }
  assert.deepEqual(errors, [], 'no uncaught browser errors')
  console.log(reactionsOnly ? `Reply reactions (${phase}): root and reply assertions passed at desktop and phone widths.` : 'Reply broadcast: both production consumers, desktop/phone, toggle, routing, pending and unresolved retry passed.')
} finally {
  await browser.close()
  await stopProcess(admin)
}
