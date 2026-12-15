import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createAdminProxy } from '../tenant-handoff/admin-proxy.mjs'
import { createSidebarMenuFixtures } from '../sidebar-menus/fixtures.mjs'
import { captureBillingState, respondBillingShell } from './shell.mjs'

/** Browser entry and exact-org OAuth launch; UOA creation is a separate boundary. */
export const verifyEmptyTeamRecovery = async ({ browser, device, width, output }) => {
  const app = 'https://nessie.test', tenant = 'https://acme.nessie.test', provider = 'https://identity.nessie.test'
  const organisation = { externalOrgId: 'uoa-empty-org', name: 'Acme', slug: 'acme', iconUrl: null, theme: null }
  const results = []
  for (const role of ['owner', 'admin', 'member']) {
    const context = await browser.newContext({ viewport: { width, height: device === 'phone' ? 844 : 900 },
      hasTouch: width < 500, locale: 'en-GB' })
    try {
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'empty-team-existing-session')
        localStorage.setItem('nessie.language', 'en-GB')
      })
      const shell = createSidebarMenuFixtures({ session: (me) => ({ ...me,
        auth: { ...me.auth, providerId: 'uoa', providerType: 'uoa' },
        user: { ...me.user, roleIds: [role], preferences: { ...me.user.preferences, theme: 'daylight' } }, uoaTeams: [],
      }) })
      const proxy = createAdminProxy(context)
      const authorizations = []
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url()), path = url.pathname
        const json = (data) => route.fulfill({ json: { data } })
        if (path.startsWith('/api/')) {
          assert.ok(!path.startsWith('/api/v1/billing-platform/billing/'), 'empty-team recovery must not need financial data')
          if (path === '/api/hosts/resolve') return json(url.searchParams.get('host') === 'acme.nessie.test'
            ? { kind: 'organisation', organisation, signInOrigin: app, teamHostBaseDomain: 'nessie.test' }
            : { kind: null })
          if (path === '/api/hosts/team') return json({ team: null })
          if (path === '/api/auth/providers') return json([{ providerId: 'uoa', type: 'uoa', enabled: true,
            autoRedirect: false, label: 'Continue with UOA' }])
          if (path === '/api/auth/providers/uoa/authorize') {
            authorizations.push(Object.fromEntries(url.searchParams))
            assert.equal(url.searchParams.get('organizationId'), organisation.externalOrgId)
            assert.equal(url.searchParams.get('teamHint'), null, 'a removed team must not be fabricated as a target')
            assert.equal(url.searchParams.get('redirectUri'), `${app}/login`)
            return json({ authorizeUrl: `${provider}/chooser?state=${url.searchParams.get('state')}` })
          }
          return respondBillingShell(route, shell)
        }
        if (url.origin === provider) return route.fulfill({ contentType: 'text/html',
          body: '<h1>Synthetic UOA team chooser boundary</h1>' })
        if ([app, tenant].includes(url.origin)) return proxy(route)
        return route.continue()
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(tenant, { waitUntil: 'domcontentloaded' })
      const doorway = page.getByRole('button', { name: 'Choose or create a team', exact: true })
      await doorway.waitFor()
      const doorwayBox = await doorway.boundingBox()
      assert.ok(doorwayBox && doorwayBox.width >= 44 && doorwayBox.height >= 44,
        'the empty-organisation chooser needs a usable touch target')
      assert.equal(await page.locator('.admin-shell').count(), 0)
      if (role === 'owner') await captureBillingState(page, resolve(output, `${device}-empty-team.png`))
      await doorway.click()
      await page.waitForURL(`${app}/login?**`)
      const signIn = page.getByRole('button', { name: 'Get in', exact: true })
      await signIn.waitFor()
      assert.equal(new URL(page.url()).searchParams.get('intent'), 'choose-team')
      if (role === 'owner') await captureBillingState(page, resolve(output, `${device}-empty-team-sign-in.png`))
      await signIn.click()
      await page.getByRole('heading', { name: 'Synthetic UOA team chooser boundary' }).waitFor()
      assert.equal(authorizations.length, 1)
      assert.deepEqual(errors, [])
      results.push({ device, scenario: 'empty-team-chooser-entry', role, authorizations,
        providerCreation: 'not exercised; synthetic boundary only' })
    } finally { await context.close() }
  }
  return results
}
