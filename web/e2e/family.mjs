// family.nessie.works, headless: the landing page on a computer and a phone,
// then sign-up from the hero button to the family app's sign-in address, and
// the Help page in English and Czech.
//
//   pnpm --filter @nessie/web test:e2e:family
//   FAMILY_SCREENSHOTS=<folder outside the worktree> saves pictures of each step.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '../..')
const port = Number(process.env.WEB_E2E_PORT ?? 5497)
const origin = `http://127.0.0.1:${port}`
const shots = process.env.FAMILY_SCREENSHOTS ? resolve(root, process.env.FAMILY_SCREENSHOTS) : undefined
const server = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'),
  '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: resolve(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, VITE_NESSIE_API_ORIGIN: 'https://api.example.test', VITE_NESSIE_SITE: 'family' },
})
let log = ''
server.stdout.on('data', (chunk) => { log += chunk })
server.stderr.on('data', (chunk) => { log += chunk })
let browser
const errors = []
try {
  let ready = false
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (server.exitCode !== null) throw new Error(log)
    try {
      const response = await fetch(origin)
      ready = response.ok && (await response.text()).includes('/@vite/client')
      if (ready) break
    } catch { /* Wait for this worktree's server. */ }
    await new Promise((done) => setTimeout(done, 250))
  }
  assert.ok(ready, `Vite did not start: ${log}`)
  if (shots) await mkdir(shots, { recursive: true })
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })

  const open = async (width) => {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 },
      reducedMotion: 'reduce', locale: 'en-GB', deviceScaleFactor: 2 })
    await context.addInitScript(() => {
      localStorage.setItem('nessie-cookie-consent', JSON.stringify({ analytics: false }))
      localStorage.setItem('nessie.web.locale', 'en-gb')
    })
    await context.addCookies([{ name: 'nessie-cookie-consent',
      value: encodeURIComponent(JSON.stringify({ analytics: false })), url: origin }])
    // The region lookup and the family app are other services; neither is run here.
    await context.route('https://api.example.test/**', (route) => route.fulfill({ status: 204, body: '' }))
    await context.route(`${origin}/app/**`, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>sign in</title>' }))
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    return { context, page }
  }
  const shot = async (page, name, options = {}) => {
    if (shots) await page.screenshot({ path: resolve(shots, `${name}.png`), ...options })
  }
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

  // The landing page on a computer.
  {
    const { context, page } = await open(1280)
    await page.goto(origin, { waitUntil: 'networkidle' })
    await assert.doesNotReject(page.getByRole('heading', { level: 1, name: /group chat, with helpers in it/ }).waitFor())
    assert.equal(await page.locator('.f-helper-card').count(), 9, 'nine helpers are introduced')
    assert.ok(await fits(page), 'the page does not scroll sideways at 1280')
    await shot(page, 'home-desktop-top')
    await shot(page, 'home-desktop-full', { fullPage: true })
    await context.close()
  }

  // The landing page on a phone, with the menu.
  {
    const { context, page } = await open(390)
    await page.goto(origin, { waitUntil: 'networkidle' })
    assert.ok(await fits(page), 'the page does not scroll sideways at 390')
    await shot(page, 'home-phone-top')
    await shot(page, 'home-phone-full', { fullPage: true })
    await page.getByRole('button', { name: 'Menu' }).click()
    await assert.doesNotReject(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sign in' }).waitFor())
    await shot(page, 'home-phone-menu')
    await context.close()
  }

  // Sign-up: from the header button to the app's sign-in, carrying the answers.
  for (const width of [1280, 390]) {
    const { context, page } = await open(width)
    await page.goto(origin, { waitUntil: 'networkidle' })
    await page.locator('.f-hero').getByRole('link', { name: 'Start your family' }).click()
    await page.waitForURL(`${origin}/start`)
    await assert.doesNotReject(page.getByRole('heading', { level: 1, name: 'Start your family' }).waitFor())
    assert.ok(await fits(page), `sign-up does not scroll sideways at ${width}`)
    await shot(page, `start-${width === 390 ? 'phone' : 'desktop'}-empty`, { fullPage: true })
    await page.getByLabel('What should we call your family?').fill('The Carters')
    await page.getByRole('button', { name: 'Children: One more' }).click()
    await page.getByText('Homework', { exact: true }).click()
    await page.getByText('Meals and shopping', { exact: true }).click()
    await page.getByRole('button', { name: 'Grown-ups: One more' }).click()
    await page.getByRole('button', { name: 'Grown-ups: One fewer' }).click()
    await page.getByRole('button', { name: 'Grown-ups: One fewer' }).click()
    assert.equal(await page.getByRole('button', { name: 'Grown-ups: One fewer' }).isDisabled(), true,
      'a family has at least one grown-up')
    await page.getByRole('button', { name: 'Grown-ups: One more' }).click()
    await page.getByRole('button', { name: 'Grown-ups: One more' }).click()
    await shot(page, `start-${width === 390 ? 'phone' : 'desktop'}-filled`, { fullPage: true })
    await page.getByRole('button', { name: 'Continue to sign in' }).click()
    await page.waitForURL(`${origin}/app/login**`)
    const target = new URL(page.url())
    assert.equal(target.searchParams.get('launch'), 'sso')
    assert.equal(target.searchParams.get('intent'), 'family')
    assert.equal(target.searchParams.get('family'), 'The Carters')
    assert.equal(target.searchParams.get('adults'), '3')
    assert.equal(target.searchParams.get('children'), '3')
    assert.equal(target.searchParams.get('help'), 'homework,shopping')
    await context.close()
  }

  // Czech, the site's other language: its own address, words and sign-up address.
  {
    const { context, page } = await open(1280)
    await page.goto(`${origin}/cs`, { waitUntil: 'networkidle' })
    await assert.doesNotReject(page.getByRole('heading', { level: 1, name: /rodinný chat, ve kterém jsou i pomocníci/ }).waitFor())
    assert.ok(await fits(page), 'the Czech page does not scroll sideways at 1280')
    await shot(page, 'home-desktop-top-cs')
    await page.getByRole('button', { name: /Jazyk/ }).click()
    assert.equal(await page.getByRole('option').count(), 2, 'the family site offers its two languages')
    await page.keyboard.press('Escape')
    await page.locator('.f-hero').getByRole('link', { name: 'Vytvořit rodinu' }).click()
    await page.waitForURL(`${origin}/cs/zacit`)
    await assert.doesNotReject(page.getByRole('heading', { level: 1, name: 'Vytvořte si rodinu' }).waitFor())
    await shot(page, 'start-desktop-cs', { fullPage: true })
    await context.close()
  }
  // Help, in both languages, on a computer and a phone: reached from the header
  // menu, linked from the footer, every section at its stable English id.
  const helpSections = ['starting', 'who-is-in-a-family', 'what-parents-can-see', 'about-helpers', 'home', 'chat', 'lists',
    'calendar', 'notes', 'the-safe', 'keeping-children-safe', 'me', 'plans']
  for (const help of [
    { home: '/', path: '/help', label: 'Help', nav: 'Main', menu: 'Menu', name: 'en' },
    { home: '/cs', path: '/cs/napoveda', label: 'Nápověda', nav: 'Hlavní', menu: 'Nabídka', name: 'cs' },
  ]) {
    for (const width of [1280, 390]) {
      const { context, page } = await open(width)
      await page.goto(`${origin}${help.home}`, { waitUntil: 'networkidle' })
      if (width === 390) await page.getByRole('button', { name: help.menu }).click()
      await page.getByRole('navigation', { name: help.nav }).getByRole('link', { name: help.label, exact: true }).click()
      await page.waitForURL(`${origin}${help.path}`)
      await assert.doesNotReject(page.getByRole('heading', { level: 1, name: help.label, exact: true }).waitFor())
      for (const id of helpSections) {
        assert.equal(await page.locator(`h2#${id}`).count(), 1, `${help.name} Help has the section ${id}`)
      }
      assert.equal(await page.getByRole('contentinfo').getByRole('link', { name: help.label, exact: true })
        .getAttribute('href'), help.path, `the ${help.name} footer links Help`)
      assert.ok(await fits(page), `${help.name} Help does not scroll sideways at ${width}`)
      await shot(page, `help-${width === 390 ? 'phone' : 'desktop'}-${help.name}`, { fullPage: true })
      await context.close()
    }
  }
  // The header on a computer still fits with its Help link, at every width the menu is open.
  for (const width of [1280, 1024, 901]) {
    const { context, page } = await open(width)
    await page.goto(`${origin}/cs`, { waitUntil: 'networkidle' })
    assert.ok(await fits(page), `the Czech header fits at ${width}`)
    await context.close()
  }

  // A language the family site is not published in has no pages here.
  {
    const { context, page } = await open(1280)
    await page.goto(`${origin}/de`, { waitUntil: 'networkidle' })
    await assert.doesNotReject(page.getByRole('heading', { level: 1, name: 'That page is not here.' }).waitFor())
    await context.close()
  }

  // An address nothing answers says so, in the family site's own page.
  {
    const { context, page } = await open(1280)
    await page.goto(`${origin}/sales`, { waitUntil: 'networkidle' })
    await assert.doesNotReject(page.getByRole('heading', { level: 1, name: 'That page is not here.' }).waitFor())
    await assert.doesNotReject(page.getByRole('banner').getByRole('link', { name: 'Nessie Family' }).waitFor())
    await context.close()
  }

  assert.deepEqual(errors, [], 'no page errors')
  console.log('family site: ok')
} finally {
  await browser?.close()
  server.kill()
}
