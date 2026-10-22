import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { closeChatRail, openChatDoorway } from './header-doorway.mjs'

/** Full document reloads under the actual URL on a route without written help. */
export const verifyRailReload = async ({ page, width, directory, frameForPage }) => {
  const pathname = new URL(page.url()).pathname
  const heading = page.getByRole('heading', { name: pathname === '/projects' ? 'Projects' : 'Site agents', exact: true })
  const family = pathname === '/projects' ? 'fallback' : 'page'
  const tabs = page.getByRole('tablist', { name: 'Help and chat', exact: true })

  await tabs.waitFor({ state: 'detached' })
  assert.equal(await page.getByTestId('help-rail').getByRole('button', { name: 'Close', exact: true }).count(), 1,
    'The open Chat rail has one Close control')
  assert.equal(new URL(page.url()).searchParams.get('assistant'), 'chat')
  await page.screenshot({ path: resolve(directory, `reload-${family}-chat-${width}.png`), animations: 'disabled' })
  await closeChatRail(page, { hasHelp: false })
  await page.getByTestId('help-rail').waitFor({ state: 'hidden' })
  if (width === 390) await page.getByRole('dialog', { name: 'Chat', exact: true }).waitFor({ state: 'hidden' })
  await page.reload()
  await heading.waitFor()
  const frame = await frameForPage(page)
  // Hidden frames stop animation-frame polling; wait for the admitted Chat surface before checking persistence.
  await frame.waitForFunction(() => Boolean(document.querySelector('textarea')), undefined, { polling: 50 })
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await tabs.count(), 0, 'No-help routes never render a tablist')
  assert.equal(new URL(page.url()).searchParams.get('assistant'), 'chat', 'Chat mode survives a full reload')
  await page.getByTestId('help-rail').waitFor({ state: 'hidden' })
  if (width === 390) await page.getByRole('dialog', { name: 'Chat', exact: true }).waitFor({ state: 'hidden' })
  await openChatDoorway(page, { hasHelp: false })
  await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('assistant'), 'chat')
  await page.screenshot({ path: resolve(directory, `reload-${family}-chat-reopened-${width}.png`), animations: 'disabled' })
  return frame
}
