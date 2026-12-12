// Exercise the real bottom-left account menu; only auth and native IPC are fixtures.
import assert from 'node:assert/strict'
import path from 'node:path'

const id = '88888888-8888-4888-8888-888888888888'
const org = '55555555-5555-4555-8555-555555555555'
const project = '66666666-6666-4666-8666-666666666666'
const team = '99999999-9999-4999-8999-999999999999'
const me = {
  auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
  context: { bootstrapMode: false, channelId: null, organizationId: org, projectId: project, teamId: team },
  session: { issuedAt: new Date().toISOString(), sessionId: 'dictation-launcher' },
  user: { superAdmin: false, displayName: 'Demo User', email: 'demo@example.test', id, roleIds: ['owner'],
    preferences: { fontScale: 'medium', language: 'en-GB', theme: 'nessie' } },
  memberships: [{ organizationId: org, role: 'owner', projects: [{ projectId: project,
    teams: [{ teamId: team, teamName: 'Demo Team' }] }] }],
  uoaTeams: [{ organizationId: 'demo-org', teamId: 'demo-team', localTeamId: team, teamName: 'Demo Team', active: true }],
}
const token = `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({
  sid: me.session.sessionId, sub: id, org, project, team, roles: ['owner'],
  iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
})).toString('base64url')}.fixture`

export async function checkDictationLaunchers(browser, origin, output) {
  for (const platform of ['macos', 'windows', 'browser', 'mobile', 'older-desktop']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await context.addInitScript(({ token, platform }) => {
      localStorage.setItem('nessie.admin.token', token)
      if (platform === 'browser') return
      window.__nessieLocalDictation = true
      window.__nessieNativeDictationControls = platform !== 'older-desktop'
      window.__dictationOpens = 0
      if (platform === 'mobile') { window.ReactNativeWebView = { postMessage: () => {} }; return }
      window.__nessieDesktopPlatform = platform === 'older-desktop' ? 'windows' : platform
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
        transformCallback: () => 1, unregisterCallback: () => {},
        invoke: async (command, args) => {
          if (command === 'desktop_dictation' && args.action === 'open') {
            window.__dictationOpens += 1
            if (window.__dictationOpens === 1) throw new Error('window')
          }
          return null
        },
      }
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} }
    }, { token, platform })
    await context.route('**/api/**', async route => {
      const pathname = new URL(route.request().url()).pathname
      let data = []
      if (pathname === '/api/auth/me') data = me
      else if (pathname === '/api/auth/refresh') data = { token, me }
      else if (pathname === '/api/auth/accounts') data = { accounts: [] }
      else if (pathname === '/api/hosts/resolve') data = { kind: null, signInOrigin: origin }
      else if (pathname === '/api/auth/providers') data = []
      else if (pathname === '/api/v1/messaging/alerts/summary') data = {
        assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 }, unreadCount: 0,
      }
      else if (pathname === '/api/v1/billing-platform/news') data = { articles: [], notificationsMuted: false, unreadCount: 0 }
      else if (pathname === '/api/v1/messaging/threads/activity') data = { hasMore: false, items: [], unreadTotal: 0 }
      else if (pathname === '/api/v1/identity/organizations/current' || pathname === '/api/v1/messaging/personal-assistant'
        || pathname === '/api/v1/billing-platform/announcements/banner') data = null
      await route.fulfill({ json: { data } })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(45_000)
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.routeWebSocket('**/api/v1/messaging/activity*', socket => socket.onMessage(() => {}))
    await page.goto(`${origin}/e2e/debug-login/fixture.html?rail=1`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    const launcher = page.getByRole('button', { name: 'Nessie Dictation', exact: true })
    if (['macos', 'windows'].includes(platform)) {
      await launcher.waitFor()
      await page.screenshot({ path: path.join(output, `dictation-menu-${platform}.png`) })
      await launcher.click()
      await page.getByRole('alert').filter({ hasText: 'Could not open or read dictation settings' }).waitFor()
      assert.equal(await page.evaluate(() => window.__dictationOpens), 1)
      await launcher.click()
      await page.getByRole('menu', { name: 'Account menu' }).waitFor({ state: 'hidden' })
      assert.equal(await page.evaluate(() => window.__dictationOpens), 2)
    } else {
      assert.equal(await launcher.count(), 0, `${platform} must not advertise an unsupported launcher`)
    }
    assert.deepEqual(errors, [], `${platform}: uncaught browser errors`)
    await context.close()
  }
  console.log('Dictation account menu: Mac/Windows launch, failure/retry, browser/mobile/older-shell exclusion passed')
}
