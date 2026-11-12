import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'vite'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { resolveAdminPort } from '../../../scripts/dev-ports.mjs'
const directory = fileURLToPath(new URL('.', import.meta.url))
const base = `http://localhost:${resolveAdminPort()}`
const output = process.env.LOGIN_HIERARCHY_SCREENSHOTS ?? resolve(directory, '../../../e2e/screenshots/login-hierarchy')
const server = await createServer({ configFile: resolve(directory, 'vite.config.mjs') })
await server.listen()
await mkdir(output, { recursive: true })
assert.ok((await fetch(`${base}/fixture.html`).then(r => r.text())).includes('@vite/client'))
const browser = await launchBrowser()
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
const box = async locator => {
  const rect = await locator.boundingBox()
  assert.ok(rect)
  return rect
}
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const open = async (state) => {
      await page.goto(`${base}/fixture.html?state=${state}`)
      await page.evaluate(() => document.fonts.ready)
    }
    const shot = name => page.screenshot({ path: `${output}/${width}-${name}.png` })
    const getIn = page.getByRole('button', { name: 'Get in' })

    // Plain: the mark, one line and the button in the middle; nothing moves.
    await open('plain')
    await page.getByRole('heading', { name: 'Are you ready to own the world?' }).waitFor()
    const button = await box(getIn)
    assert.ok(Math.abs(button.x + button.width / 2 - width / 2) <= 1, 'the button is centred')
    assert.equal(await page.locator('.signin-aside').count(), 0)
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
    const footer = await box(page.locator('.signin-footer'))
    assert.ok(footer.y + footer.height <= 900 && footer.y > button.y + button.height, 'the footer closes the page')
    await page.getByRole('link', { name: 'Documentation' }).waitFor()
    await shot('plain')
    assert.ok(await noOverflow(page))

    // Signed in elsewhere: the teams beside the button when wide, under it when not.
    await open('teams')
    const first = await box(page.getByRole('link', { name: /Design/ }))
    const action = await box(getIn)
    if (width >= 1024) assert.ok(first.x > action.x + action.width, 'the teams are on the right')
    else assert.ok(first.y > action.y + action.height, 'the teams follow the button')
    assert.equal(await page.getByRole('link', { name: /Finance/ }).count(), 0, 'no address, no link')
    await page.getByText('Address unavailable').waitFor()
    await shot('teams')
    assert.ok(await noOverflow(page))

    for (const state of ['notice', 'adding']) {
      await open(state)
      await page.locator('.signin-cta').waitFor()
      await shot(state)
      assert.ok(await noOverflow(page))
    }

    await open('teams')
    await page.getByLabel('Language').selectOption('cs')
    await page.getByRole('button', { name: 'Vstoupit' }).waitFor()
    await page.getByRole('heading', { name: 'Vaše týmy' }).waitFor()
    await shot('teams-cs')
    assert.ok(await noOverflow(page))

    // The downloads the footer opens: one row per build, nothing to expand.
    await open('downloads')
    await page.getByRole('link', { name: 'Mac Apple silicon · M1 and later' }).waitFor()
    await page.getByRole('link', { name: 'Mac Intel processors' }).waitFor()
    await page.getByRole('link', { name: 'Nessie Computer for Mac Apple silicon', exact: true }).waitFor()
    assert.equal(await page.locator('.signin-downloads button, .signin-downloads summary').count(), 0)
    await shot('downloads')
    assert.ok(await noOverflow(page))
    assert.deepEqual(errors, [])
    console.log(`${width}px: plain, teams, notice, adding, Czech and downloads passed`)
    await page.close()
  }
} finally { await browser.close(); await server.close() }
