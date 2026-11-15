import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.WEBSITE_CHAT_LOCALIZATION_PORT ?? 5489)
const origin = `http://127.0.0.1:${port}`
const shots = process.env.WEBSITE_CHAT_SHOTS_DIR
if (!shots) throw new Error('Set WEBSITE_CHAT_SHOTS_DIR to an evidence folder outside the checkout')
await mkdir(shots, { recursive: true })
const server = await createServer({ root, server: { host: '127.0.0.1', port, strictPort: true } })
await server.listen()
let browser
try {
  assert.match(await (await fetch(`${origin}/e2e/localization.html`)).text(), /@vite\/client/)
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ locale: 'en-US', viewport: { width, height: 844 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${origin}/e2e/localization.html`)
    const chat = page.locator('nessie-chat')
    await chat.getByText('Zeptejte se nás', { exact: true }).waitFor()
    await chat.getByText('Obvykle odpovídáme do několika minut', { exact: true }).waitFor()
    await chat.getByRole('link', { name: 'Přečíst' }).waitFor()
    await chat.getByLabel(/^Jméno/).fill('Demo visitor')
    await chat.getByLabel(/^E-mail/).fill('demo@example.com')
    await chat.getByPlaceholder('Napište zprávu…').fill('Ahoj, potřebuju poradit')
    await chat.locator('#nc-consent').check()
    await page.screenshot({ path: resolve(shots, `widget-cs-${width}.png`) })
    await page.evaluate(() => { document.documentElement.lang = 'de' })
    await chat.getByText('Fragen Sie uns', { exact: true }).waitFor()
    assert.equal(await chat.getByPlaceholder('Nachricht schreiben…').inputValue(), 'Ahoj, potřebuju poradit')
    assert.equal(await chat.getByLabel(/^Name/).inputValue(), 'Demo visitor')
    assert.equal(await chat.locator('#nc-consent').isChecked(), false)
    await chat.locator('#nc-consent').check()
    await chat.getByRole('button', { name: 'Chat starten', exact: true }).click()
    await page.waitForFunction(() => window.localizationStart !== undefined)
    assert.deepEqual(await page.evaluate(() => ({ text: window.localizationStart.consentText,
      source: window.localizationStart.consentSourceText, language: window.localizationStart.language })),
    { text: 'Ich akzeptiere die Bedingungen.', source: 'Original agreement', language: 'de' })
    await page.goto(`${origin}/e2e/localization.html?mode=website`)
    await chat.getByText('Zeptejte se nás', { exact: true }).waitFor()
    await page.evaluate(() => window.localizationChat.setI18n({ locale: 'cs', translate: (key) => {
      if (key === 'help.title') return 'Podpora z webu'
      if (key === 'form.name') return 'Celé jméno'
      return undefined
    } }))
    await chat.getByText('Podpora z webu', { exact: true }).waitFor()
    await chat.getByLabel(/^Celé jméno/).waitFor()
    await chat.getByRole('link', { name: 'Přečíst' }).waitFor()
    await page.screenshot({ path: resolve(shots, `widget-website-${width}.png`) })
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Widget localization: both modes, page language, draft retention and consent passed at 1280/390 px')
} finally {
  await browser?.close()
  await server.close()
}
