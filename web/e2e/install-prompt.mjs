// Run against the shared website dev server or a local prerendered build.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { chromium } from 'playwright-core'

const origin = process.env.WEB_E2E_ORIGIN ?? 'http://127.0.0.1:5173'
const locales = new URL('../src/i18n/locales/', import.meta.url)
const json = (lang, file) => JSON.parse(readFileSync(new URL(`${lang}/${file}.json`, locales), 'utf8'))
const normalize = (text) => text.replace(/\s+/g, ' ').trim()
const source = normalize(readFileSync(new URL('../../LICENSE', import.meta.url), 'utf8').replace(/^#+ /gm, ''))
const browser = await chromium.launch({ headless: true })
const errors = []

try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({
      permissions: ['clipboard-read', 'clipboard-write'],
      reducedMotion: 'reduce',
      viewport: { width, height: width === 390 ? 844 : 880 },
    })
    await context.addInitScript(() => localStorage.setItem('nessie-cookie-consent', '{"analytics":false}'))
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort())
    const page = await context.newPage()
    page.on('pageerror', (err) => errors.push(err.message))
    const fits = async () => {
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, page.url())
    }
    const languages = width === 390 ? readdirSync(locales) : ['en-gb', 'de', 'ar']
    for (const lang of languages) {
      const routes = json(lang, 'routes')
      const agent = json(lang, 'installation').agent
      const root = lang === 'en-gb' ? '' : '/' + lang
      const licence = root + '/' + routes.licence
      const install = root + '/' + routes.docs + '/' + routes.installation
      await page.goto(origin + install + '#self-hosting', { waitUntil: 'domcontentloaded' })
      const field = page.getByRole('textbox', { name: agent.heading })
      const prompt = await field.inputValue({ timeout: 10000 })
      assert.ok(prompt.startsWith(agent.task) && prompt.endsWith(agent.checks), lang)
      assert.ok(prompt.includes('UOA_BASE_URL=https://auth.example.com'))
      assert.ok(prompt.includes(agent.access) && prompt.includes('NESSIE_DEEPSIGNAL_MCP_ENABLED=false'))
      assert.ok(prompt.includes('https://acme.example.com/design/channels'))
      assert.match(await page.locator('article.n-prose').innerText(), /bash scripts\/self-host.sh/)
      assert.equal(await page.locator('article a[href*="commercial%20licence"]').count(), 0)
      await fits()
      const button = page.getByRole('button', { name: agent.copy, exact: true })
      await button.focus()
      await button.press('Enter')
      const status = page.locator('.n-install-prompt [role=status]')
      await status.filter({ hasText: agent.copied }).waitFor()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), prompt)
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async () => { throw new DOMException('Denied', 'NotAllowedError') } },
      }))
      await button.click()
      await status.filter({ hasText: agent.manual }).waitFor()
      assert.ok(await field.evaluate((el) => document.activeElement === el
        && el.selectionStart === 0 && el.selectionEnd === el.value.length))
      await fits()
      await page.locator('article').getByRole('link', { name: json(lang, 'common').footer.licence, exact: true }).click()
      const clauses = await page.locator('#licence-text').innerText({ timeout: 10000 })
      assert.equal(decodeURI(new URL(page.url()).pathname), licence)
      assert.equal(normalize(clauses), source, lang)
      assert.equal(await page.locator('article a[href*="commercial%20licence"]').count(), 1)
      await fits()
    }
    console.log(`${languages.length} languages at ${width}px passed`)
    await context.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
