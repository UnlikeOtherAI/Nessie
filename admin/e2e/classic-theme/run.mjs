// Real admin, synthetic API data, no account or provider writes. Run locally only.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

const phase = process.env.CLASSIC_THEME_PHASE ?? 'after'
const only = new Set(process.env.CLASSIC_THEME_ONLY?.split(',') ?? [])
const output = resolve(process.env.CLASSIC_THEME_EVIDENCE_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/classic-theme'), phase)
const states = [
  ['settings', '/settings/profile', 'Profile'],
  ['appearance', '/settings/appearance', 'Appearance'],
  ['channel', `/channels/${ids.designReview}`, 'Design review'],
  ['projects', '/projects/directory', 'All projects'],
  ['board', `/projects/${ids.delivery}/board?board=${ids.sprintBoard}`, 'Sprint board'],
  ['people', '/admin/people', 'People'],
  ['clients', '/comms/dashboard', 'Dashboard'],
  ['documents', `/knowledge-base/spaces/${ids.myDocuments}?view=tree&pageId=${ids.supplier}`, 'Supplier agreement'],
]
const navStates = [['channels-menu', '/channels'], ['projects-menu', '/projects'],
  ['admin-menu', '/admin'], ['settings-menu', '/settings'], ['clients-menu', '/comms']]
const results = []
const readPalette = (element) => {
  const style = getComputedStyle(element)
  return Object.fromEntries(['--rail', '--sb', '--sb-active', '--tx', '--tx2', '--tx3', '--accent', '--ink']
    .map((key) => [key, style.getPropertyValue(key).trim()]))
}
const luminance = (rgb) => {
  const values = rgb.match(/[\d.]+/gu).slice(0, 3).map(Number).map((value) => {
    const v = value / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722
}
const contrast = (a, b) => {
  const [bright, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (bright + 0.05) / (dark + 0.05)
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const [device, viewport] of Object.entries({
    reference: { width: 1007, height: 1037 }, desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 },
  })) {
    if (process.env.CLASSIC_THEME_DEVICES && !process.env.CLASSIC_THEME_DEVICES.split(',').includes(device)) continue
    let releaseDirectory
    const directoryGate = new Promise((done) => { releaseDirectory = done })
    let directoryReady = false
    const fixture = createSidebarMenuFixtures({ session: (account) => ({ ...account,
      user: { ...account.user, preferences: { ...account.user.preferences, theme: 'nebula' } },
    }) })
    const context = await browser.newContext({ viewport, hasTouch: device === 'phone', locale: 'en-GB' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'classic-palette-fixture')
      localStorage.setItem('nessie.theme.choice', 'nebula')
      localStorage.setItem('nessie.theme.applied', 'nebula')
    })
    await context.route('**/api/**', (route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/identity/teams') return fixture.respond(route)
      // The older menu fixture predates these required directory decorations.
      return fixture.respond({ request: () => route.request(), fulfill: (options) => route.fulfill({
        ...options, json: { ...options.json, data: options.json.data.map((team) => ({ ...team,
          externallyManaged: false,
          callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false },
        })) },
      }) })
    })
    await context.route('**/api/v1/comms/overview/stages*', (route) => route.fulfill({ status: 503,
      json: { error: { code: 'READ_FAILED', message: 'Try again' } },
    }))
    await context.route('**/api/v1/tasks/projects/directory*', async (route) => {
      await directoryGate
      if (!directoryReady) return route.fulfill({ status: 503,
        json: { error: { code: 'READ_FAILED', message: 'Try again' } } })
      const rows = [[ids.delivery, 'Delivery'], [ids.website, 'Website']].map(([id, name]) => ({
        access: 'full', id, name, description: 'Product work', visibility: 'public', members: [],
        viewerIsMember: true, project: { id, name, organizationId: ids.org, avatarEmoji: null,
          avatarAttachmentId: null, memberCount: 3, createdAt: '2026-09-20T08:00:00.000Z' },
      }))
      return route.fulfill({ json: { data: rows,
        meta: { hasMore: false, nextCursor: null, prevCursor: null, total: rows.length } } })
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.setDefaultTimeout(60_000)
    page.setDefaultNavigationTimeout(180_000)
    await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
    const shot = async (name) => {
      await page.screenshot({ path: resolve(output, `${device}-${name}.png`) })
      results.push({ device, state: name, path: page.url() })
      console.log(`${phase}: ${device}/${name}`)
    }
    try {
      for (const [name, path, title] of (device === 'reference' ? states.slice(0, 1) : states)) {
        if (only.size && !only.has(name)) continue
        await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
        await page.waitForFunction(() => document.documentElement.dataset.theme === 'nebula')
        await page.getByRole('heading', { name: title, exact: true }).first().waitFor()
        // Vite may finish a cold dependency reload after the first heading.
        if (name !== 'projects') await page.waitForLoadState('networkidle')
        if (name === 'settings') await page.getByText('Product', { exact: true }).first().waitFor()
        if (name === 'clients') {
          const retry = page.locator('.sidebar-menu-retry:visible').first()
          if (device !== 'phone') {
            await retry.waitFor()
            if (phase === 'after') {
              const colors = await retry.evaluate((el) => ({ fg: getComputedStyle(el).color,
                bg: getComputedStyle(el.closest('aside')).getPropertyValue('--sb') }))
              assert(contrast(colors.fg, colors.bg) >= 4.5, 'navigation Retry text AA')
            }
          }
        }
        if (name === 'projects') {
          await shot('projects-loading')
          releaseDirectory()
          await page.getByText('Retry', { exact: true }).waitFor()
          await shot('projects-error')
          directoryReady = true
          await page.getByText('Retry', { exact: true }).click()
          await page.getByRole('table').waitFor()
        }
        await shot(name)
        if (name === 'settings' && device !== 'phone') {
          const root = await page.locator('html').evaluate(readPalette)
          const sidebar = page.locator('aside:has([data-phone-root-scroll])').first()
          const navigation = await sidebar.evaluate(readPalette)
          if (phase === 'after') {
            assert(contrast(root['--tx'], 'rgb(253, 253, 253)') >= 4.5, 'body text AA')
            assert(contrast(root['--tx3'], 'rgb(253, 253, 253)') >= 4.5, 'secondary text AA')
            assert(contrast(navigation['--tx2'], navigation['--sb']) >= 4.5, 'navigation text AA')
            const selected = sidebar.locator('[data-menu-state="current"]').first()
            const colors = await selected.evaluate((el) => {
              const s = getComputedStyle(el)
              return { bg: s.backgroundColor, fg: s.color }
            })
            assert(contrast(colors.fg, colors.bg) >= 4.5, 'selected row AA')
          }
          results.push({ device, root, navigation })
          await page.getByRole('button', { name: 'Account menu', exact: true }).click()
          await page.getByRole('menu').first().waitFor()
          await shot('account-menu')
          await page.keyboard.press('Escape')
          await page.getByRole('button', { name: 'New status', exact: true }).click()
          await page.getByRole('dialog').first().waitFor()
          await shot('status-dialog')
        }
      }
      if (device === 'phone') {
        for (const [name, path] of navStates) {
          if (only.size && !only.has(name)) continue
          await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
          await page.locator('.sidebar-menu:visible').first().waitFor()
          if (name === 'clients-menu') await page.locator('.sidebar-menu-retry:visible').first().waitFor()
          await shot(name)
          if (name === 'channels-menu') {
            const list = page.locator('.admin-sidebar-nav:visible').first()
            for (const [colorScheme, background] of [
              ['dark', 'rgb(28, 29, 33)'], ['light', 'rgb(255, 255, 255)'],
            ]) {
              await page.emulateMedia({ colorScheme })
              if (phase === 'after') {
                await page.waitForFunction(({ colorScheme, background }) => {
                  const list = document.querySelector('.admin-sidebar-nav')
                  return document.documentElement.dataset.deviceAppearance === colorScheme
                    && list && getComputedStyle(list).backgroundColor === background
                }, { colorScheme, background })
                const palette = await list.evaluate(readPalette)
                assert(contrast(palette['--tx2'], background) >= 4.5, `${colorScheme} navigation text AA`)
              }
              await shot(`${name}-${colorScheme}`)
            }
          }
        }
      }
      assert.deepEqual(errors, [], `${device}: no browser errors`)
    } catch (error) {
      await shot('failure')
      throw error
    } finally { await context.close() }
  }
  await writeFile(resolve(output, only.size ? 'results-focused.json' : 'results.json'), JSON.stringify(results, null, 2))
  console.log(`Classic theme ${phase}: ${results.length} captures/checks passed. ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
