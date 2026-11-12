import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'

// Real shell, team menu, form, persistence and session switching. Only HTTP is
// controlled. Upstream atomic creation is covered by the PostgreSQL suites.
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  assert.ok((await fetch(ADMIN_URL).then(response => response.text())).includes('@vite/client'))
  for (const width of [1280, 390]) for (const scope of ['team', 'organization']) {
    console.log(`Creation recovery: ${width}px ${scope}`)
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    const base = createReadCacheFixtures({ navigationStyle: 'classic' })
    const target = { externalOrgId: scope === 'team' ? ids.org : '22222222-2222-4222-8222-000000000001',
      externalTeamId: '22222222-2222-4222-8222-000000000002' }
    let selected = ids.team
    let available = false
    let switches = 0
    let attempts = 0
    const operations = new Map()
    const token = team => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + 3600, sub: ids.user, team,
    })).toString('base64url')}.fixture`
    const me = () => ({
      auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
      context: { bootstrapMode: false, organizationId: selected === ids.team ? ids.org : target.externalOrgId,
        projectId: ids.project, teamId: selected },
      session: { issuedAt: new Date().toISOString(), sessionId: '22222222-2222-4222-8222-000000000003' },
      user: { id: ids.user, displayName: 'Fixture Owner', email: 'owner@example.test',
        roleIds: ['owner'], preferences: { navigationStyle: 'classic' } },
      uoaTeams: [{ active: true, teamId: selected,
        organizationId: selected === ids.team ? ids.org : target.externalOrgId,
        label: 'Creation fixture',
        orgName: 'Fixture organisation', role: 'owner', orgRole: 'owner' }],
    })
    await context.addInitScript(value => {
      if (localStorage.getItem('nessie.admin.token')) return
      localStorage.setItem('nessie.admin.token', value)
      localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token: value }))
    }, token(selected))
    await context.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      const reply = data => route.fulfill({ json: { data } })
      if (path === '/api/hosts/resolve') return reply({ kind: null })
      if (path === '/api/auth/accounts') return reply({ accounts: [] })
      if (path === '/api/themes') return reply({ themes: [], organizationDefault: null,
        teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true })
      if (path === '/api/auth/me') return reply(me())
      if (path === '/api/auth/providers') return reply([{ providerId: 'uoa', type: 'uoa', enabled: true, label: 'UnlikeOtherAI' }])
      if (path === '/api/organizations/current') return reply({ id: ids.org, name: 'Fixture organisation',
        role: 'owner', administration: { status: 'allowed' }, theme: null, logoAttachmentId: null,
        stripImageMetadata: true, nameManagedExternally: true })
      if (path === '/api/teams/slug-available') return reply({ available: true })
      if (path === '/api/teams/organizations' || path === '/api/teams/teams') {
        attempts += 1
        const input = route.request().postDataJSON()
        const prior = operations.get(input.idempotencyKey)
        if (prior) assert.deepEqual(prior, input, 'retry keeps the exact original input')
        else operations.set(input.idempotencyKey, input)
        if (attempts === 1) return route.abort('connectionreset') // committed, response lost
        if (!available) return route.fulfill({ status: 502, json: { error: {
          code: 'UOA_DIRECTORY_UNAVAILABLE', message: 'Fixture outage',
        } } })
        return reply(target)
      }
      if (path === '/api/auth/uoa/team') {
        assert.deepEqual(route.request().postDataJSON(), {
          organizationId: target.externalOrgId, teamId: target.externalTeamId,
        })
        switches += 1
        selected = target.externalTeamId
        return reply({ token: token(selected), me: me() })
      }
      if (path === '/api/auth/refresh') return reply({ token: token(selected), me: me() })
      return base.respond(route)
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.setDefaultTimeout(45_000)
    page.setDefaultNavigationTimeout(120_000)
    await page.routeWebSocket('**/api/activity*', socket => socket.onMessage(() => {}))
    await page.goto(`${ADMIN_URL}/channels`)
    try {
      await page.locator('button[aria-label="Switch team"]:visible').first().click()
    } catch (error) {
      throw new Error(`Creation fixture did not reach the team menu (${width}, ${scope}).\n`
        + `URL: ${page.url()}\n${errors.join('\n')}\n`
        + (await page.locator('body').innerText()).slice(0, 4000), { cause: error })
    }
    await page.getByRole('button', { name: 'Add team', exact: true }).click()
    let dialog = page.getByRole('dialog')
    if (scope === 'organization') {
      const choice = dialog.getByRole('radio', { name: 'New organisation', exact: true })
      if (await choice.count()) await choice.click()
      else {
        await dialog.getByRole('button', { name: 'What to create', exact: true }).click()
        await page.getByRole('listbox').getByRole('option', { name: 'New organisation', exact: true }).click()
      }
    }
    await dialog.getByRole('textbox', { name: /^Name\s*\*?$/ }).fill('Recovered creation')
    await dialog.getByRole('button', { name: scope === 'team' ? 'Create team' : 'Create organisation', exact: true }).click()
    await page.waitForFunction(() => Object.keys(localStorage).some(key => key.includes('creation%3A') || key.includes('creation:v1:')))
    await dialog.getByRole('button', { name: 'Creating…', exact: true }).waitFor()
    await page.reload()
    dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Creating…', exact: true }).waitFor()
    assert.equal(await dialog.count(), 1, 'header and rail share one recovery dialog')
    assert.equal(await dialog.getByRole('textbox', { name: /^Name\s*\*?$/ }).inputValue(), 'Recovered creation')
    available = true
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(operations.size, 1, 'reload did not create a second intent')
    assert.ok(attempts >= 2)
    assert.equal(switches, 1, 'duplicate shell mounts share completion')
    assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.includes('creation:v1:'))), false)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    await context.close()
  }
  console.log('Creation recovery passed through Add team on desktop/phone; zero screenshots captured.')
} finally {
  await browser.close()
  await stopProcess(admin)
}
