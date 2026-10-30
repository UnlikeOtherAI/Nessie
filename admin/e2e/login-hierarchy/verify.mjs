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
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${base}/fixture.html`)
    await page.getByRole('button', { name: 'Log in or sign up' }).waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: `${output}/${width}-en.png` })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.getByRole('button', { name: 'Mac', exact: true }).click()
    await page.getByRole('link', { name: 'Apple silicon M1 and later' }).waitFor()
    await page.locator('summary').click()
    await page.getByRole('link', { name: 'Mac executor Apple silicon' }).waitFor()
    await page.screenshot({ path: `${output}/${width}-expanded.png` })
    await page.getByLabel('Language').selectOption('cs')
    await page.getByRole('button', { name: 'Přihlásit se nebo registrovat' }).waitFor()
    await page.getByRole('button', { name: 'Mac', exact: true }).click()
    await page.locator('summary').click()
    await page.screenshot({ path: `${output}/${width}-cs.png` })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
    console.log(`${width}px: English, Czech, Mac choices and More passed`)
    await page.close()
  }
} finally { await browser.close(); await server.close() }
