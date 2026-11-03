import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { closeChatRail, openChatDoorway, settleChatRail } from './header-doorway.mjs'

/** With the drawer closed, a reloaded page mounts the host shell but keeps its frame blank: the
 * protected document (and its session handoff) loads only once Chat is shown. */
const assertFrameWaits = async (page) => {
  await page.waitForFunction(() => document.querySelectorAll('[data-nessie-embed-host]').length === 1)
  assert.equal(page.frames().some((frame) => frame.url().includes('/site-agent/embed/')), false,
    'A closed drawer must not load the protected frame')
}

/** Full document reloads preserve both tab selection and drawer visibility on guided pages,
 * and preserve the direct Chat surface on routes without written help. */
export const verifyRailReload = async ({ page, width, directory, frameForPage }) => {
  const pathname = new URL(page.url()).pathname
  const hasHelp = pathname === '/admin/site-agents'
  const heading = page.getByRole('heading', { name: pathname === '/projects' ? 'Projects' : 'Site agents', exact: true })
  const family = hasHelp ? 'page' : 'fallback'
  const tabs = page.getByRole('tablist', { name: 'Help and assistant', exact: true })

  if (!hasHelp) {
    assert.equal(await tabs.count(), 0, 'Projects has no written help and opens Chat directly')
    assert.equal(await page.getByTestId('help-rail').getByRole('button', { name: 'Close', exact: true }).count(), 1)
    assert.equal(new URL(page.url()).searchParams.get('assistant'), 'chat')
    await settleChatRail(page)
    await page.screenshot({ path: resolve(directory, `reload-${family}-chat-${width}.png`), animations: 'disabled' })
    await closeChatRail(page, { hasHelp: false })
    await page.getByTestId('help-rail').waitFor({ state: 'hidden' })
    if (width === 390) await page.getByRole('dialog', { name: 'Page assistant', exact: true }).waitFor({ state: 'hidden' })
    await page.reload()
    await heading.waitFor()
    await assertFrameWaits(page)
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await tabs.count(), 0, 'No-help routes never render a tablist')
    assert.equal(new URL(page.url()).searchParams.get('assistant'), 'chat', 'Chat mode survives a full reload')
    await page.getByTestId('help-rail').waitFor({ state: 'hidden' })
    if (width === 390) await page.getByRole('dialog', { name: 'Page assistant', exact: true }).waitFor({ state: 'hidden' })
    await openChatDoorway(page, { hasHelp: false })
    const frame = await frameForPage(page)
    await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    await settleChatRail(page)
    await page.screenshot({ path: resolve(directory, `reload-${family}-chat-reopened-${width}.png`), animations: 'disabled' })
    return frame
  }

  for (const mode of ['Help', 'Assistant']) {
    const selected = page.getByRole('tab', { name: mode, exact: true })
    if (!await selected.isVisible()) {
      await page.getByRole('button', { name: 'Assistant', exact: true }).click()
      await selected.waitFor()
    }
    await selected.click()
    await page.waitForFunction((mode) => new URLSearchParams(location.search).get('assistant')
      === (mode === 'Assistant' ? 'chat' : null), mode)
    await page.reload()
    await heading.waitFor()
    await selected.waitFor()
    assert.equal(await selected.getAttribute('aria-selected'), 'true', `${mode} must survive a full reload`)
    const bounds = await tabs.boundingBox()
    assert.ok(bounds && bounds.height >= 20 && bounds.height <= 28,
      `Help/Chat should keep its compact height at ${width}px: ${JSON.stringify(bounds)}`)
    await settleChatRail(page)
    await page.screenshot({ path: resolve(directory, `reload-${family}-${mode.toLowerCase()}-${width}.png`),
      animations: 'disabled' })
    await page.getByTestId('help-rail').getByRole('button', { name: 'Hide help', exact: true }).click()
    await tabs.waitFor({ state: 'hidden' })
    await page.reload()
    await heading.waitFor()
    await assertFrameWaits(page)
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await tabs.isVisible(), false, `${mode} drawer stays closed after reload`)
    assert.equal(new URL(page.url()).searchParams.get('assistant'), mode === 'Assistant' ? 'chat' : null)
    await openChatDoorway(page, { hasHelp: true, mode: null })
    await selected.waitFor()
    assert.equal(await selected.getAttribute('aria-selected'), 'true', `${mode} selection survives close and reopen`)
    assert.equal(new URL(page.url()).searchParams.get('assistant'), mode === 'Assistant' ? 'chat' : null)
  }
  await page.getByRole('tab', { name: 'Assistant', exact: true }).click()
  const frame = await frameForPage(page)
  await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
  return frame
}
