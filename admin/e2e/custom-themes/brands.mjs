import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import AdmZip from 'adm-zip'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'

/** Real theme APIs and shell, with only the external UOA avatar boundary stubbed. */
export const verifyBrandedThemes = async ({ page, api, token, out }) => {
  const selectTheme = async (name) => {
    const saved = page.waitForResponse((response) => response.url().endsWith('/api/auth/me/preferences')
      && response.request().method() === 'PATCH')
    await page.locator('label').filter({ has: page.getByRole('radio', { name, exact: true }) }).click()
    assert.equal((await saved).status(), 200)
  }
  const seed = await seedTeam(api)
  const channel = seed.channels[0]
  const messages = await call(`/api/v1/messaging/threads/${channel.defaultThreadId}/messages?limit=50`, { token })
  if (!messages.length) for (const content of [
    'The prototype review is scheduled for Thursday. Please add any open questions here.',
    'Navigation and contrast checks are complete. The updated screens are ready for review.',
    'Next step: confirm the release checklist and share the final notes in Release Notes.',
  ]) await call(`/api/v1/messaging/threads/${channel.defaultThreadId}/messages`, { token, method: 'POST', body: { content } })
  let avatarSource = 'generated'
  const avatarBytes = new AdmZip(resolve(REPO_ROOT, 'docs/examples/themes/skoda-auto.zip')).readFile('team.png')
  await page.route('**/api/v1/identity/team/avatar*', async (route) => {
    const method = route.request().method()
    assert.ok(route.request().headers().authorization, 'UOA relay remains authenticated')
    if (method === 'PUT' || method === 'DELETE') {
      avatarSource = method === 'PUT' ? 'uploaded' : 'generated'
      await route.fulfill({ json: { data: { ok: true } } }); return
    }
    const generated = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">'
      + '<rect width="64" height="64" rx="12" fill="#64748b"/>'
      + '<text x="32" y="42" text-anchor="middle" fill="white" font-size="28">DE</text></svg>'
    await route.fulfill({ body: avatarSource === 'generated' ? generated : avatarBytes,
      contentType: avatarSource === 'generated' ? 'image/svg+xml' : 'image/png',
      headers: { 'x-uoa-avatar-source': avatarSource } })
  })
  const directoryRoute = async (route) => {
    const response = await route.fetch(), payload = await response.json()
    payload.data = payload.data.map((team) => ({ ...team, externallyManaged: true }))
    await route.fulfill({ response, json: payload })
  }
  await page.route('**/api/v1/identity/teams', directoryRoute)
  const previous = await call('/api/v1/identity/themes', { token })
  for (const theme of previous.themes) if (['Škoda Auto', 'Škoda Light', 'Škoda Dark', 'Digiteq Automotive'].includes(theme.manifest.name)) {
    await call(`/api/v1/identity/themes/${theme.id}?scope=${theme.scope}`, { token, method: 'DELETE' })
  }
  for (const [file, name, accent] of [
    ['skoda-auto', 'Škoda Light', 'rgb(14, 58, 47)'],
    ['skoda-dark', 'Škoda Dark', 'rgb(14, 58, 47)'],
    ['digiteq-automotive', 'Digiteq Automotive', 'rgb(171, 193, 237)'],
  ]) {
    await page.goto(`${ADMIN_URL}/settings/appearance`)
    await page.getByRole('button', { name: 'Upload Custom Theme', exact: true }).click()
    await page.getByLabel('ZIP file').setInputFiles(resolve(REPO_ROOT, `docs/examples/themes/${file}.zip`))
    await page.getByRole('dialog').getByText(name, { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Upload', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await selectTheme(name)
    await page.waitForFunction((accent) =>
      getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === accent, accent)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: `Delete ${name}`, exact: true }).scrollIntoViewIfNeeded()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.screenshot({ path: resolve(out, `${file}-phone-grid.png`) })
    await page.setViewportSize({ width: 1440, height: 1000 })
    const desktopContext = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 } })
    await desktopContext.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), token)
    try {
      const desktop = await desktopContext.newPage(), errors = []
      desktop.on('pageerror', (error) => errors.push(error.message))
      await desktop.emulateMedia({ reducedMotion: 'reduce' })
      await desktop.goto(`${ADMIN_URL}/channels/${channel.id}`)
      await desktop.getByText('Navigation and contrast checks are complete.', { exact: false }).waitFor()
      await desktop.waitForFunction((accent) =>
        getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === accent, accent)
      const wordmark = desktop.getByAltText(name, { exact: true }).first()
      await wordmark.waitFor(); await wordmark.evaluate((image) => image.decode())
      assert.equal(await wordmark.evaluate((image) => image.naturalWidth > 0 && image.clientWidth >= 144), true)
      const switcher = desktop.getByRole('button', { name: 'Switch team', exact: true }).first()
      await switcher.locator('img').waitFor(); await switcher.locator('img').evaluate((image) => image.decode())
      assert.match(await switcher.locator('img').getAttribute('src'), /^data:image\/png;base64,/)
      if (file.startsWith('skoda-')) {
        const colors = await desktop.evaluate(() => {
          const root = getComputedStyle(document.documentElement)
          const nav = getComputedStyle(document.querySelector('.admin-topbar'))
          const sidebar = getComputedStyle(document.querySelector('.resizable-sidebar > aside'))
          const body = getComputedStyle(document.querySelector('#admin-shell-main'))
          return { main: root.getPropertyValue('--main').trim(), text: root.getPropertyValue('--tx').trim(),
            rail: nav.getPropertyValue('--rail').trim(), sidebar: nav.getPropertyValue('--sb').trim(),
            navText: nav.getPropertyValue('--tx').trim(), scheme: nav.colorScheme,
            bodyBackground: body.backgroundColor, sidebarBackground: sidebar.backgroundColor,
            sidebarText: sidebar.color }
        })
        assert.equal(colors.main, 'rgb(255, 255, 255)')
        assert.equal(colors.bodyBackground, 'rgb(255, 255, 255)')
        if (file === 'skoda-dark') {
          assert.equal(colors.rail, 'rgb(0, 39, 29)'); assert.equal(colors.sidebar, 'rgb(14, 58, 47)')
          assert.equal(colors.navText, 'rgb(255, 255, 255)'); assert.equal(colors.scheme, 'dark')
          assert.equal(colors.sidebarBackground, 'rgb(14, 58, 47)'); assert.equal(colors.sidebarText, 'rgb(255, 255, 255)')
        } else assert.equal(colors.scheme, 'light')
        await switcher.click()
        const menu = desktop.getByRole('menu', { name: 'Teams', exact: true })
        await menu.waitFor()
        const menuText = await menu.evaluate((element) => getComputedStyle(element).getPropertyValue('--tx').trim())
        assert.equal(menuText, colors.text, 'body portal retains surface text palette')
        await desktop.keyboard.press('Escape')
        await desktop.screenshot({ path: resolve(out, `${file}-desktop-regression.png`) })
        await desktop.getByRole('button', { name: 'Turn on focus mode', exact: true }).filter({ visible: true }).click()
        await desktop.waitForFunction(() => getComputedStyle(document.querySelector('.admin-topbar'))
          .getPropertyValue('--rail').trim() === 'rgb(36, 36, 36)')
        await desktop.getByRole('button', { name: 'Turn off focus mode', exact: true }).filter({ visible: true }).click()
        await desktop.waitForFunction((rail) => getComputedStyle(document.querySelector('.admin-topbar'))
          .getPropertyValue('--rail').trim() === rail, colors.rail)
      }
      assert.deepEqual(errors, [])
    } finally { await desktopContext.close() }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${ADMIN_URL}/channels`)
    if (file.startsWith('skoda-')) {
      const rail = file === 'skoda-dark' ? 'rgb(0, 39, 29)' : 'rgb(217, 235, 217)'
      const headerColors = await page.locator('.phone-contextual-root > header').filter({ visible: true })
        .evaluate((header) => ({ background: getComputedStyle(header).backgroundColor,
          text: getComputedStyle(header).color }))
      assert.equal(headerColors.background, rail)
      if (file === 'skoda-dark') assert.equal(headerColors.text, 'rgb(255, 255, 255)')
      await call('/api/auth/me/preferences', { token, method: 'PATCH', body: { focusModeEnabled: true } })
      await page.reload()
      await page.waitForFunction(() => [...document.querySelectorAll('.phone-contextual-root > header')]
        .some((header) => header.getBoundingClientRect().width > 0
          && getComputedStyle(header).backgroundColor === 'rgb(255, 255, 255)'))
      await call('/api/auth/me/preferences', { token, method: 'PATCH', body: { focusModeEnabled: false } })
      await page.reload()
      await page.waitForFunction((rail) => [...document.querySelectorAll('.phone-contextual-root > header')]
        .some((header) => header.getBoundingClientRect().width > 0
          && getComputedStyle(header).backgroundColor === rail), rail)
    }
    await page.getByRole('button', { name: 'Switch team', exact: true }).filter({ visible: true }).click()
    await page.getByRole('menu', { name: 'Teams', exact: true }).getByAltText(name, { exact: true }).waitFor()
    await page.screenshot({ path: resolve(out, `${file}-phone-menu.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1440, height: 1000 })
    if (file === 'digiteq-automotive') {
      await page.goto(`${ADMIN_URL}/admin/teams/${seed.team.id}`)
      await page.getByRole('button', { name: 'Upload image', exact: true }).waitFor()
      await page.locator('input[type=file]').setInputFiles({ name: 'override.png', mimeType: 'image/png', buffer: avatarBytes })
      await page.waitForFunction(() => [...document.querySelectorAll('img')].some((image) => image.src.startsWith('blob:')))
      const active = page.getByRole('button', { name: 'Switch team', exact: true }).first().locator('img')
      await active.evaluate((image) => image.decode())
      assert.match(await active.getAttribute('src'), /^blob:/)
      assert.equal(await page.getByAltText(name, { exact: true }).first().isVisible(), true)
      await page.getByRole('button', { name: 'Remove', exact: true }).click()
      await page.waitForFunction(() => {
        const image = document.querySelector('button[aria-label="Switch team"] img')
        return image?.getAttribute('src')?.startsWith('data:image/png;base64,')
      })
      avatarSource = 'provider'
      await page.reload()
      await active.waitFor()
      await page.waitForFunction(() => document.querySelector('button[aria-label="Switch team"] img')
        ?.getAttribute('src')?.startsWith('blob:'))
      avatarSource = 'generated'
    }
    await page.goto(`${ADMIN_URL}/settings/appearance`)
    await page.getByRole('group', { name: 'Admin theme', exact: true }).getByText('Forest', { exact: true }).click()
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'forest')
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.admin-topbar'))
      .getPropertyValue('--rail').trim() === 'rgb(10, 22, 15)')
    assert.equal(await page.locator(`img[alt="${name}"]`).filter({ visible: true }).count() > 0, true)
    assert.equal(await page.locator('header').getByAltText(name, { exact: true }).count(), 0)
    if (file.startsWith('skoda-')) {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`${ADMIN_URL}/channels`)
      await page.waitForFunction(() => [...document.querySelectorAll('.phone-contextual-root > header')]
        .some((header) => header.getBoundingClientRect().width > 0
          && getComputedStyle(header).backgroundColor === 'rgb(10, 22, 15)'))
      if (file === 'skoda-dark') {
        await call('/api/auth/me/preferences', { token, method: 'PATCH', body: { theme: 'nessie' } })
        await page.reload()
        await page.waitForFunction(() => [...document.querySelectorAll('.phone-contextual-root > header')]
          .some((header) => header.getBoundingClientRect().width > 0
            && getComputedStyle(header).backgroundColor === 'rgb(11, 23, 42)'))
        await page.screenshot({ path: resolve(out, 'nessie-phone-root.png') })
      }
      await page.setViewportSize({ width: 1440, height: 1000 })
      await page.goto(`${ADMIN_URL}/settings/appearance`)
    }
    await selectTheme(name)
    await page.getByRole('button', { name: `Delete ${name}`, exact: true }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('radio', { name, exact: true }).waitFor({ state: 'hidden' })
    await page.waitForFunction(() => !document.documentElement.dataset.theme?.startsWith('custom:'))
    assert.equal(await page.locator(`img[alt="${name}"]`).count(), 0)
    console.log(`${name}: actual ZIP, shell logos, phone menu, selection and deletion passed.`)
  }
  await page.unroute('**/api/v1/identity/teams', directoryRoute)
}
