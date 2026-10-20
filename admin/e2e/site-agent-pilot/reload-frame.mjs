import assert from 'node:assert/strict'
import { resolve } from 'node:path'

/** Full document reloads under the actual BrowserRouter URL, including a page with no Help contribution. */
export const verifyRailReload = async ({ page, width, directory, frameForPage }) => {
  const heading = page.getByRole('heading', { name: new URL(page.url()).pathname === '/projects'
    ? 'Projects' : 'Site agents', exact: true })
  const family = new URL(page.url()).pathname === '/projects' ? 'fallback' : 'page'
  for (const mode of ['Help', 'Chat']) {
    await page.getByRole('tab', { name: mode, exact: true }).click()
    await page.waitForFunction((mode) => new URLSearchParams(location.search).get('assistant')
      === (mode === 'Chat' ? 'chat' : null), mode)
    await page.reload()
    await heading.waitFor()
    const selected = page.getByRole('tab', { name: mode, exact: true })
    await selected.waitFor()
    assert.equal(await selected.getAttribute('aria-selected'), 'true', `${mode} must survive a full reload`)
    const bounds = await page.getByRole('tablist', { name: 'Help and chat', exact: true }).boundingBox()
    assert.ok(bounds && bounds.height >= 20 && bounds.height <= 28,
      `Help/Chat should keep its compact height at ${width}px: ${JSON.stringify(bounds)}`)
    await page.screenshot({ path: resolve(directory, `reload-${family}-${mode.toLowerCase()}-${width}.png`),
      animations: 'disabled' })
    await page.getByRole('button', { name: 'Hide help', exact: true }).click()
    await page.getByRole('tablist', { name: 'Help and chat', exact: true }).waitFor({ state: 'hidden' })
    await page.reload()
    await heading.waitFor()
    const frame = await frameForPage(page)
    // Hidden frames stop animation-frame polling. Wait for the actual admitted
    // chat to initialize before proving that the remembered drawer stays shut.
    await frame.waitForFunction(() => Boolean(document.getElementById('site-agent-message')), undefined, { polling: 50 })
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await page.getByRole('tablist', { name: 'Help and chat', exact: true }).isVisible(), false)
    assert.equal(new URL(page.url()).searchParams.get('assistant'), mode === 'Chat' ? 'chat' : null)
    await page.getByRole('button', { name: 'Help and chat', exact: true }).click()
    await selected.waitFor()
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await selected.getAttribute('aria-selected'), 'true')
    assert.equal(new URL(page.url()).searchParams.get('assistant'), mode === 'Chat' ? 'chat' : null)
  }
  await page.getByRole('tab', { name: 'Chat', exact: true }).click()
  const frame = await frameForPage(page)
  await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
  return frame
}
