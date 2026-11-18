import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_PORT, ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, me as fixtureMe } from '../sidebar-menus/fixtures.mjs'

// A family's address and creation (docs/plans/2026-11-17-family-teams/build.md, "As built" → address and creation),
// against a mocked API, at 1280 and 390 px:
//
// 1. The work app's create dialog makes no family: Nessie Family is a separate app with the same sign-in
//    (docs/standards/team-hosts.md, "Two apps, one sign-in").
// 2. The admin served under /app on a family address behind a local proxy whose root is a stand-in website: the
//    family website's sign-up link, its answers kept across the provider round trip in this origin's
//    sessionStorage (never a cookie), the code arriving on /app/login, the family created after sign-in and the
//    family's setup route opened with the answers still there; the router, the manifest and the service worker
//    under /app. Nothing reaches UOA.
const proofDir = process.env.NESSIE_FAMILY_ADDRESS_PROOF_DIR ?? join(homedir(), '.nessie/testing/family-address')
const PROXY_PORT = Number(process.env.NESSIE_FAMILY_PROXY_PORT ?? 5577)
const FAMILY_ORIGIN = `http://family.localhost:${PROXY_PORT}`
const expiry = Math.floor(Date.now() / 1000) + 3600
const jwt = (team) => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({ exp: expiry,
  team })).toString('base64url')}.fixture`
const created = { externalOrgId: 'uoa-org-carters', externalTeamId: 'uoa-team-carters' }
const familyTeam = { organizationId: created.externalOrgId, teamId: created.externalTeamId, label: 'The Carters',
  orgName: 'The Carters', interface: 'family' }
const workTeam = { organizationId: 'uoa-org-acme', teamId: 'uoa-team-acme', label: 'Acme', orgName: 'Acme',
  interface: 'work' }

/** A stand-in for family.nessie.works: its root is the website, /app and the admin's files are the admin's. */
const startFamilyProxy = () => new Promise((ready) => {
  const upstreamHeaders = (headers) => ({ ...headers, host: `127.0.0.1:${ADMIN_PORT}` })
  const server = http.createServer((request, response) => {
    if (request.url === '/' || request.url === '/start') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end('<!doctype html><title>Nessie Family</title><h1>The family website</h1>')
      return
    }
    const upstream = http.request({ host: '127.0.0.1', port: ADMIN_PORT, path: request.url, method: request.method,
      headers: upstreamHeaders(request.headers) }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(response)
    })
    upstream.on('error', () => { response.writeHead(502); response.end() })
    request.pipe(upstream)
  })
  server.on('upgrade', (request, socket, head) => {
    const upstream = net.connect(ADMIN_PORT, '127.0.0.1', () => {
      const lines = Object.entries(upstreamHeaders(request.headers)).map(([key, value]) => `${key}: ${value}`)
      upstream.write(`${request.method} ${request.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`)
      upstream.write(head)
      socket.pipe(upstream).pipe(socket)
    })
    upstream.on('error', () => socket.destroy())
  })
  server.listen(PROXY_PORT, '127.0.0.1', () => ready(server))
})

const watchErrors = (page) => {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.stack ?? String(error)))
  return errors
}

const viewports = [{ name: 'desktop', width: 1280, height: 900 }, { name: 'phone', width: 390, height: 844 }]
// A running dev server from this worktree is reused: a cold Vite transforms the app for minutes.
const admin = await startAdmin({ reuseExisting: true })
const proxy = await startFamilyProxy()
let browser
try {
  browser = await launchBrowser()
  await mkdir(proofDir, { recursive: true })
  // An installed shell can know only its pinned origin. Launch and relaunch
  // at the same URL the Family binary opens, without a team session.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'en-GB' })
    try {
      await context.addInitScript(() => {
        window.ReactNativeWebView = { postMessage() {} }
        window.__nessieNativeAdminOrigin = location.origin
        window.__nessieNativeShell = { platform: 'ios', formFactor: 'phone' }
      })
      const shell = createSidebarMenuFixtures()
      let signedIn = false
      await context.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/hosts/resolve') return route.fulfill({ json: { data: { kind: null,
          signInOrigin: FAMILY_ORIGIN, interfaceApp: { interface: 'family', basePath: '/app' } } } })
        if (!signedIn && (path === '/api/auth/refresh' || path === '/api/auth/me')) {
          return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'Sign in' } } })
        }
        if (path === '/api/auth/providers') return route.fulfill({ json: { data: [
          { providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI', enabled: true, autoRedirect: false },
        ] } })
        return shell.respond(route)
      })
      const page = await context.newPage()
      const checkSignIn = async () => {
        await page.getByRole('img', { name: 'Nessie Family', exact: true }).waitFor()
        await page.getByRole('button', { name: /Get in|UnlikeOtherAI/ }).click({ trial: true })
        await page.locator('.entry-stage').waitFor({ state: 'hidden' })
        assert.equal(new URL(page.url()).pathname, '/app/login')
      }
      await page.goto(FAMILY_ORIGIN + '/app')
      await checkSignIn()
      await page.screenshot({ path: resolve(proofDir, 'installed-family-login.png') })
      await page.reload()
      await checkSignIn()
      console.log('PASS installed Family opens sign-in from its entry address and after a reload')

      // Regular Nessie starts at the origin root. A pending notification can
      // select an outdated route before that root chooses its normal landing.
      const work = await context.newPage()
      await work.addInitScript(() => { window.__nessiePendingPushPath = '/retired-notification-destination' })
      await work.goto(ADMIN_URL)
      await work.getByRole('button', { name: /Get in|UnlikeOtherAI/ }).click({ trial: true })
      await work.locator('.entry-stage').waitFor({ state: 'hidden' })
      assert.equal(new URL(work.url()).pathname, '/login')
      await work.screenshot({ path: resolve(proofDir, 'installed-work-login.png') })
      console.log('PASS regular Nessie opens sign-in after a cold start with an outdated route')

      signedIn = true
      await work.evaluate(() => localStorage.setItem('nessie.admin.token', 'team-fixture'))
      await work.goto(ADMIN_URL)
      await work.getByRole('heading', { name: 'Page not found' }).waitFor()
      await work.getByRole('link', { name: 'Back to channels' }).click()
      await work.waitForURL(url => url.pathname.startsWith('/channels'))
      console.log('PASS a signed-in person can return to Channels from a broken link')
    } finally { await context.close() }
  }
  for (const viewport of viewports) {
    // 1. The dialog on the work app: no Family choice.
    {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale: 'en-GB' })
      await context.addInitScript(() => { window.localStorage.setItem('nessie.admin.token', 'family-fixture') })
      let account
      const session = () => ({ ...account, auth: { ...account.auth, providerId: 'uoa', providerType: 'uoa' },
        session: { ...account.session, interface: 'work' }, uoaTeams: [{ ...workTeam, active: true }],
        context: { ...account.context, teamInterface: 'work', outsideApp: false } })
      const shell = createSidebarMenuFixtures({ session: (fixture) => { account = fixture; return session() } })
      let creates = 0
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/auth/providers') return route.fulfill({ json: { data: [{ providerId: 'uoa', type: 'uoa',
          label: 'UnlikeOtherAI', enabled: true, autoRedirect: false }] } })
        if (path === '/api/teams/organizations') { creates += 1; return route.fulfill({ status: 500, json: {} }) }
        return shell.respond(route)
      })
      const page = await context.newPage()
      const errors = watchErrors(page)
      try {
        await page.goto(`${ADMIN_URL}/channels`, { timeout: 600_000 })
        await page.waitForURL(viewport.width < 768 ? (url) => url.pathname === '/channels'
          : (url) => /^\/channels\/[^/]+$/u.test(url.pathname))
        await page.getByRole('button', { name: 'Switch team', exact: true }).filter({ visible: true }).click()
        await page.getByRole('menu', { name: 'Teams', exact: true })
          .getByRole('button', { name: 'Add team', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await dialog.waitFor()
        assert.equal(await dialog.getByRole('radio', { name: 'Family', exact: true }).count(), 0, 'No Family choice')
        assert.doesNotMatch(await dialog.innerText(), /family/iu)
        await page.screenshot({ path: resolve(proofDir, `dialog-${viewport.name}-no-family.png`) })
        assert.equal(creates, 0)
        assert.deepEqual(errors, [])
        console.log(`PASS ${viewport.name}: the work app's create dialog offers no family`)
      } finally { await context.close() }
    }

    // 2. The family address, behind the proxy.
    {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale: 'en-GB' })
      let signedIn = false
      let switched = false
      let account
      // A family sign-in that finished in the person's work team: a family session with no family yet, which
      // names no work team, until the new family is made and entered.
      const session = () => ({ ...account, auth: { ...account.auth, providerId: 'uoa', providerType: 'uoa' },
        session: { ...account.session, interface: 'family' },
        uoaTeams: switched ? [{ ...familyTeam, active: true }] : [],
        context: { ...account.context, teamInterface: switched ? 'family' : 'work', outsideApp: !switched } })
      const shell = createSidebarMenuFixtures({ session: (fixture) => { account = fixture; return session() } })
      const steps = []
      const seen = []
      let redirectUri = null
      await context.route('**/api/**', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        const path = url.pathname
        seen.push(`${request.method()} ${path}`)
        const data = (value) => route.fulfill({ json: { data: value } })
        if (path === '/api/hosts/resolve') {
          assert.equal(url.searchParams.get('host'), 'family.localhost')
          return data({ kind: null, signInOrigin: FAMILY_ORIGIN, interfaceApp: { interface: 'family', basePath: '/app' } })
        }
        if (path === '/api/auth/providers') return data([{ providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI',
          enabled: true, autoRedirect: false }])
        if (!signedIn && (path === '/api/auth/refresh' || path === '/api/auth/me')) {
          return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'Sign in' } } })
        }
        if (path === '/api/auth/providers/uoa/authorize') {
          redirectUri = url.searchParams.get('redirectUri')
          steps.push('authorize')
          // The provider sends the code straight back to the address it was given.
          const callback = new URL(redirectUri)
          callback.searchParams.set('code', 'fixture-code')
          callback.searchParams.set('state', url.searchParams.get('state'))
          return data({ authorizeUrl: callback.href })
        }
        if (path === '/api/auth/session' && request.method() === 'POST') {
          steps.push(`exchange ${request.postDataJSON().redirectUri}`)
          signedIn = true
          account ??= structuredClone(fixtureMe)
          return data({ token: jwt(workTeam.teamId), me: session(), firstSignIn: true })
        }
        if (path === '/api/teams/organizations') {
          const { idempotencyKey, ...body } = request.postDataJSON()
          assert.ok(idempotencyKey)
          steps.push(`create ${JSON.stringify(body)}`)
          return data({ ...created, interface: 'family' })
        }
        if (path === '/api/auth/uoa/team') {
          steps.push('switch')
          switched = true
          return data({ token: jwt(created.externalTeamId), me: session() })
        }
        // The setup screen reads the person's own first-run record, as the real API answers it: none yet.
        if (path === '/api/settings/scoped') return data({ settings: [] })
        if (path === '/api/billing/region' && request.method() === 'POST') return data({ region: 'UK', can_set: false })
        if (path === '/api/billing/region') return data({ region: null, suggested_region: 'UK', can_set: true })
        if (path === '/api/hosts/address') { steps.push('land'); return data({ url: `${FAMILY_ORIGIN}/app` }) }
        return shell.respond(route)
      })
      const page = await context.newPage()
      const errors = watchErrors(page)
      const shot = (step) => page.screenshot({ path: resolve(proofDir, `family-${viewport.name}-${step}.png`) })
      try {
        // The website is this host's root, not the app.
        await page.goto(`${FAMILY_ORIGIN}/`)
        await page.getByRole('heading', { name: 'The family website' }).waitFor()
        await page.goto(`${FAMILY_ORIGIN}/app/login?launch=sso&intent=family&family=The%20Carters&adults=2`
          + '&children=1&help=homework,shopping', { timeout: 600_000 })
        const signIn = page.getByRole('button', { name: /Get in|UnlikeOtherAI/ })
        await signIn.waitFor()
        assert.equal(new URL(page.url()).pathname, '/app/login', 'The router keeps the app under its folder')
        await page.waitForFunction(() =>
          document.querySelector('link[rel="manifest"]')?.getAttribute('href') === '/family.webmanifest')
        // The family address is Nessie Family's doorway: its logo, one of its welcome lines, its two
        // languages, and none of the work app's links.
        await page.getByRole('img', { name: 'Nessie Family', exact: true }).waitFor()
        const welcome = Object.values(JSON.parse(await readFile(
          new URL('../../src/i18n/locales/en-GB/family-sign-in.json', import.meta.url), 'utf8')).headlines)
        await page.waitForFunction((lines) => lines.includes(document.querySelector('.signin-title')?.textContent),
          welcome)
        assert.deepEqual(await page.getByRole('combobox', { name: 'Language' }).locator('option').allTextContents(),
          ['English (UK)', 'Čeština'])
        assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 0, 'No work links on this doorway')
        assert.equal(await page.getByRole('link', { name: 'Documentation' }).count(), 0)
        assert.equal(await page.evaluate(() => document.querySelector('link[rel="icon"]')?.getAttribute('href')),
          '/family/logo/favicon-48.png')
        await shot('sign-in')
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        await signIn.click()
        // The family's first steps, in the family shell, under the app's folder.
        await page.waitForURL((url) => url.pathname === '/app/family/setup', { timeout: 60_000 })
        await page.getByRole('heading', { name: 'Set up your family', exact: true }).waitFor({ timeout: 60_000 })
        assert.equal(redirectUri, `${FAMILY_ORIGIN}/app/login`, 'The code comes back to the family app')
        assert.deepEqual(steps, ['authorize', `exchange ${FAMILY_ORIGIN}/app/login`,
          'create {"name":"The Carters","language":"en-GB"}', 'switch', 'land'])
        const kept = await page.evaluate(() => JSON.parse(sessionStorage.getItem('nessie.admin.family-sign-up')))
        assert.deepEqual(kept, { name: 'The Carters', adults: 2, children: 1, help: ['homework', 'shopping'],
          launched: true })
        const cookies = await context.cookies()
        assert.equal(cookies.some((cookie) => /Carters|homework/.test(decodeURIComponent(cookie.value))), false,
          'The answers never ride in a cookie')
        const scope = await page.evaluate(async () => {
          for (let tries = 0; tries < 50; tries += 1) {
            const registration = await navigator.serviceWorker.getRegistration('/app/')
            if (registration) return registration.scope
            await new Promise((resolve) => setTimeout(resolve, 200))
          }
          return null
        })
        assert.equal(scope, `${FAMILY_ORIGIN}/app/`, 'The service worker never claims the website')
        await shot('setup')
        assert.deepEqual(errors, [])
        console.log(`PASS ${viewport.name}: the family website's sign-up opens the new family's setup under /app`)
      } catch (error) {
        await writeFile(resolve(proofDir, `family-${viewport.name}-diagnostic.txt`),
          `${page.url()}\n${steps.join('\n')}\n--- requests\n${seen.join('\n')}\n--- page\n`
          + `${await page.locator('body').innerText()}\n${errors.join('\n')}`)
        throw error
      } finally { await context.close() }
    }

    // 4. An invitation to a family, opened in the work app, is sent to the family address to be accepted there.
    {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale: 'en-GB' })
      await context.addInitScript(() => { window.localStorage.setItem('nessie.admin.token', 'family-fixture') })
      let account
      const shell = createSidebarMenuFixtures({ session: (fixture) => {
        account = fixture
        return { ...account, auth: { ...account.auth, providerId: 'uoa', providerType: 'uoa' },
          session: { ...account.session, interface: 'work' }, uoaTeams: [{ ...workTeam, active: true }],
          context: { ...account.context, teamInterface: 'work', outsideApp: false } }
      } })
      const invite = new URLSearchParams({ uoa_invite_org: created.externalOrgId,
        uoa_invite_team: created.externalTeamId })
      const familySignIn = `${FAMILY_ORIGIN}/app/login?${invite}`
      let switches = 0
      await context.route('**/api/**', async (route) => {
        const url = new URL(route.request().url())
        if (url.pathname === '/api/team/invitations/app') {
          assert.equal(url.searchParams.get('teamId'), created.externalTeamId)
          return route.fulfill({ json: { data: { url: familySignIn } } })
        }
        if (url.pathname === '/api/auth/uoa/team') {
          switches += 1
          return route.fulfill({ status: 403, json: { error: { code: 'TEAM_NOT_AVAILABLE', message: 'No' } } })
        }
        return shell.respond(route)
      })
      const page = await context.newPage()
      try {
        await page.goto(`${ADMIN_URL}/login?${invite}`, { timeout: 600_000 })
        await page.waitForURL((url) => url.origin === FAMILY_ORIGIN && url.pathname === '/app/login'
          && url.searchParams.get('uoa_invite_team') === created.externalTeamId, { timeout: 60_000 })
        assert.equal(switches, 0, 'never entered from the work session')
        console.log(`PASS ${viewport.name}: a family's invitation opened in the work app goes to the family address`)
      } finally { await context.close() }
    }

    // 3. Somebody already signed in opens a crafted sign-up link: nothing is created until they press.
    {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale: 'en-GB' })
      await context.addInitScript(() => { window.localStorage.setItem('nessie.admin.token', 'family-fixture') })
      let account
      const shell = createSidebarMenuFixtures({ session: (fixture) => {
        account = fixture
        return { ...account, auth: { ...account.auth, providerId: 'uoa', providerType: 'uoa' },
          session: { ...account.session, interface: 'family' }, uoaTeams: [],
          context: { ...account.context, teamInterface: 'work', outsideApp: true } }
      } })
      let creates = 0
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/hosts/resolve') return route.fulfill({ json: { data: { kind: null,
          signInOrigin: FAMILY_ORIGIN, interfaceApp: { interface: 'family', basePath: '/app' } } } })
        if (path === '/api/teams/organizations') { creates += 1; return route.fulfill({ status: 500, json: {} }) }
        return shell.respond(route)
      })
      const page = await context.newPage()
      const errors = watchErrors(page)
      try {
        await page.goto(`${FAMILY_ORIGIN}/app/login?intent=family&family=Not%20mine&adults=2&children=0`,
          { timeout: 600_000 })
        const name = page.getByLabel('Family name')
        await name.waitFor()
        assert.equal(await name.inputValue(), 'Not mine', 'The name is offered, not used')
        await page.getByRole('button', { name: 'Create family', exact: true }).waitFor()
        await page.waitForTimeout(2_000)
        assert.equal(creates, 0, 'Opening a link while signed in creates nothing by itself')
        await page.screenshot({ path: resolve(proofDir, `confirm-${viewport.name}.png`) })
        assert.deepEqual(errors, [])
        console.log(`PASS ${viewport.name}: a signed-in visit to a sign-up link asks before creating anything`)
      } finally { await context.close() }
    }
  }
} finally {
  await browser?.close()
  proxy.close()
  await stopProcess(admin)
}
