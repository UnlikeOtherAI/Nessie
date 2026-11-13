import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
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
const locales = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']
const catalogs = Object.fromEntries(await Promise.all(locales.map(async locale => [locale,
  JSON.parse(await readFile(resolve(directory, '../../src/i18n/locales', locale, 'auth.json'), 'utf8')),
])))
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
    await page.addInitScript(() => {
      const sample = new URL(window.location.href).searchParams.get('sample')
      if (sample !== null) Math.random = () => Number(sample)
    })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const open = async (state, language = 'en-GB', key) => {
      const sample = key ? '&sample=' + ((Number(key) - 0.5) / 50) : ''
      await page.goto(`${base}/fixture.html?state=${state}&language=${language}${sample}`)
      await page.evaluate(() => document.fonts.ready)
    }
    const shot = name => page.screenshot({ path: `${output}/${width}-${name}.png` })
    const getIn = page.getByRole('button', { name: 'Get in' })

    // Plain: the mark, one line and the button in the middle; nothing moves.
    await open('plain')
    await page.locator('h1.signin-title').waitFor()
    assert.ok(Object.values(catalogs['en-GB'].surface.headlines).includes(await page.locator('h1').innerText()))
    const button = await box(getIn)
    assert.ok(Math.abs(button.x + button.width / 2 - width / 2) <= 1, 'the button is centred')
    assert.equal(await page.locator('.signin-aside').count(), 0)
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
    const footer = await box(page.locator('.signin-footer'))
    assert.ok(footer.y + footer.height <= 900 && footer.y > button.y + button.height, 'the footer closes the page')
    const hrefOf = name => page.getByRole('link', { name, exact: true }).getAttribute('href')
    assert.equal(await hrefOf('Download'), 'https://nessie.works/download')
    assert.equal(await hrefOf('Documentation'), 'https://nessie.works/docs')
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
    const original = await page.locator('h1.signin-title').innerText()
    const selected = Object.entries(catalogs['en-GB'].surface.headlines).find(([, text]) => text === original)?.[0]
    assert.ok(selected)
    await page.getByLabel('Language').selectOption('cs')
    await page.getByRole('button', { name: 'Vstoupit' }).waitFor()
    await page.getByRole('heading', { name: 'Vaše týmy' }).waitFor()
    assert.equal(await page.locator('h1').innerText(), catalogs.cs.surface.headlines[selected],
      'changing language and re-rendering retains the selected message slot')
    await shot('teams-cs')
    assert.ok(await noOverflow(page))

    // Both selection boundaries, a local song and the longest heading in each language.
    // Sampling is injected only into this isolated fixture, never into production.
    for (const locale of locales) {
      const headlines = catalogs[locale].surface.headlines
      const longest = Object.keys(headlines).reduce((a, b) => headlines[a].length >= headlines[b].length ? a : b)
      for (const key of new Set(['01', '50', longest])) {
        await open('plain', locale, key)
        await page.getByRole('heading', { name: headlines[key], exact: true }).waitFor()
        const title = await box(page.locator('h1.signin-title'))
        const cta = await box(page.locator('.signin-cta'))
        assert.ok(title.y + title.height <= cta.y, 'headline does not cover the sign-in action')
        assert.ok(await noOverflow(page), locale + ' headline stays within the viewport')
        assert.equal(await page.locator('h1').evaluate(node => node.scrollWidth <= node.clientWidth), true)
        if (locale === 'cs' && key === '50') await shot('song-cs')
      }
    }
    await open('adding', 'en-GB', '50')
    await page.getByRole('heading', { name: catalogs['en-GB'].accounts.addTitle, exact: true }).waitFor()

    assert.deepEqual(errors, [])
    console.log(`${width}px: plain, teams, notice, adding, stable language switching and seven-language headlines passed`)
    await page.close()
  }
} finally { await browser.close(); await server.close() }
