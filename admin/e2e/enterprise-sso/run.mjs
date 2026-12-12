import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { loginFixture, ssoFixture } from './fixtures.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/enterprise-sso')
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const intent = 'A'.repeat(43)
const group = process.env.NESSIE_SSO_E2E_GROUP ?? 'all'
assert.ok(['all', 'status', 'login', 'loading'].includes(group), 'Unknown enterprise SSO case group')
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  for (const name of process.env.NESSIE_SSO_E2E_VIEWPORT ? [process.env.NESSIE_SSO_E2E_VIEWPORT] : ['phone', 'desktop']) {
    if (group === 'all' || group === 'loading') {
      const fixture = ssoFixture({ delay: 2500 })
      const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'sso-owner' })
      const { page } = await context.newPage()
      await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
      await page.goto(`${ADMIN_URL}/admin/security?tab=sso`, { waitUntil: 'domcontentloaded' })
      await page.getByText('Checking single sign-on…', { exact: true }).waitFor()
      await page.screenshot({ path: resolve(output, `${name}-loading.png`) })
      await page.getByTestId('organization-sso').waitFor()
      await context.close()
      console.log(`${name}: loading`)
    }
    for (const state of ['login', 'loading'].includes(group) ? [] : ['empty', 'draft', 'active', 'disabled', 'suspended', 'local', 'unavailable', 'admin', 'member', 'open-error', 'reauth']) {
      if (process.env.NESSIE_SSO_E2E_STATE && !process.env.NESSIE_SSO_E2E_STATE.split(',').includes(state)) continue
      const role = state === 'admin' || state === 'member' ? state : 'owner'
      const fixture = ssoFixture({ role, mode: state === 'local' ? 'local' : 'uoa', empty: state === 'empty',
        state: ['draft', 'disabled', 'suspended'].includes(state) ? state : 'active',
        fail: state === 'unavailable', failManagement: state === 'reauth' ? 'reauth' : state === 'open-error' })
      const context = await openViewportContext(browser, { name, route: fixture.respond, token: `sso-${role}` })
      const { page, errors } = await context.newPage()
      await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
      await page.goto(`${ADMIN_URL}/admin/security?tab=sso`, { waitUntil: 'domcontentloaded' })
      if (state === 'unavailable') {
        await page.getByText('Single sign-on status is unavailable.', { exact: false }).waitFor()
        assert.equal(await page.getByRole('button', { name: 'Manage in UnlikeOtherAI', exact: true }).count(), 0)
      } else if (state === 'member') {
        await page.getByText('Only organisation admins can see this page.', { exact: true }).waitFor()
        assert.equal(fixture.calls.length, 0)
      } else {
        await page.getByTestId('organization-sso').waitFor()
        const manage = page.getByRole('button', { name: 'Manage in UnlikeOtherAI', exact: true })
        if (state === 'admin' || state === 'local') assert.equal(await manage.count(), 0)
        if (state === 'open-error' || state === 'reauth') {
          await manage.click()
          await page.getByRole('alert').filter({ hasText: state === 'reauth'
            ? 'UnlikeOtherAI needs a fresh sign-in' : 'We couldn’t open UnlikeOtherAI settings.' }).waitFor()
          assert.equal(await manage.isEnabled(), true)
        }
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
      await page.screenshot({ path: resolve(output, `${name}-${state}.png`) })
      console.log(`${name}: ${state}`)
      if (state === 'active') {
        await page.goto(`${ADMIN_URL}/admin/organisation?tab=profile`, { waitUntil: 'domcontentloaded' })
        const doorway = page.getByRole('link', { name: /Single sign-on/ })
        await doorway.waitFor()
        assert.equal(await doorway.getAttribute('href'), '/admin/security?tab=sso')
        await page.screenshot({ path: resolve(output, `${name}-organisation-doorway.png`) })
        await doorway.click()
        await page.getByTestId('organization-sso').waitFor()
        await page.route('https://authentication.example/**', (route) => route.fulfill({ body: '<h1>UnlikeOtherAI settings</h1>', contentType: 'text/html' }))
        await page.getByRole('button', { name: 'Manage in UnlikeOtherAI', exact: true }).click()
        try { await page.getByRole('heading', { name: 'UnlikeOtherAI settings' }).waitFor() }
        catch (error) {
          await page.screenshot({ path: resolve(output, `${name}-handoff-failed.png`) })
          console.log('Management calls:', fixture.calls)
          throw error
        }
        assert.ok(fixture.calls.some((path) => path.endsWith('/management-continuation')))
      }
      assert.deepEqual(errors, [], `${name}/${state}`)
      await context.close()
    }
    for (const state of ['status', 'loading'].includes(group) ? [] : ['valid', 'invalid', 'native', 'native-unavailable']) {
      if (process.env.NESSIE_SSO_E2E_LOGIN_STATE && state !== process.env.NESSIE_SSO_E2E_LOGIN_STATE) continue
      const fixture = loginFixture({ failBrowser: state === 'native-unavailable' })
      const context = await openViewportContext(browser, { name, route: fixture.respond, token: '' })
      const { page, errors } = await context.newPage()
      if (state.startsWith('native')) await page.addInitScript(() => {
        window.__nessieDesktopPlatform = 'macos'
        window.__enterpriseBrowserUrls = []
        window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => undefined }
        window.__TAURI_INTERNALS__ = {
          invoke: async (command, args) => {
            if (command === 'plugin:opener|open_url') window.__enterpriseBrowserUrls.push(args.url)
            return command === 'plugin:deep-link|get_current' ? null : 1
          },
          metadata: { currentWebview: { label: 'main', windowLabel: 'main' }, currentWindow: { label: 'main' } },
          transformCallback: () => 1,
          unregisterCallback: () => undefined,
        }
      })
      await page.route('https://authentication.example/**', (route) => route.fulfill({ body: '<h1>UnlikeOtherAI sign-in</h1>', contentType: 'text/html' }))
      await page.goto(`${ADMIN_URL}/login?sso_intent=${state === 'invalid' ? 'invalid' : intent}`)
      const button = page.getByRole('button', { name: 'Continue with UnlikeOtherAI', exact: true })
      await page.waitForFunction(() => !new URL(location.href).searchParams.has('sso_intent'))
      if (state === 'valid') {
        await button.waitFor()
        await page.screenshot({ path: resolve(output, `${name}-login-${state}.png`) })
        await button.click()
        await page.getByRole('heading', { name: 'UnlikeOtherAI sign-in' }).waitFor()
        assert.equal(fixture.launches.length, 1)
        assert.equal(fixture.launches[0].searchParams.get('ssoIntent'), intent)
        assert.ok(fixture.launches[0].searchParams.get('codeChallenge'))
        assert.ok(fixture.launches[0].searchParams.get('state'))
      } else {
        try {
          await page.getByText(state === 'invalid' ? 'This organisation sign-in link is invalid.'
            : 'Open your organisation’s sign-in link in a web browser.', { exact: false }).waitFor()
        } catch (error) {
          await page.screenshot({ path: resolve(output, `${name}-login-${state}-failed.png`) })
          console.log('Login page errors:', errors)
          throw error
        }
        assert.equal(await button.count(), 0)
        assert.equal(fixture.launches.length, 0)
        if (state.startsWith('native')) {
          const continueInBrowser = page.getByRole('button', { name: 'Continue in browser', exact: true })
          await continueInBrowser.click()
          if (state === 'native-unavailable') {
            await page.getByText('We couldn’t open the browser sign-in. Try again.', { exact: true }).waitFor()
            assert.equal(await continueInBrowser.isEnabled(), true)
          } else {
            await page.waitForFunction(() => window.__enterpriseBrowserUrls.length === 1)
            assert.deepEqual(await page.evaluate(() => window.__enterpriseBrowserUrls),
              [`https://app.example/login?sso_intent=${intent}`])
          }
          assert.deepEqual(fixture.browserEntries, [intent])
          assert.equal(await page.getByText('Sign-in couldn’t be completed. Try again.', { exact: true }).count(), 0)
        }
        await page.screenshot({ path: resolve(output, `${name}-login-${state}.png`) })
      }
      await context.close()
      console.log(`${name}: login-${state}`)
    }
  }
  console.log(`Enterprise SSO ${group} journeys passed.`)
} finally { await browser.close(); await stopProcess(server) }
