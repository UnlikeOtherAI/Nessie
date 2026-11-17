// What an organisation's own address shows.
//
//   pnpm --filter @nessie/admin test:e2e:tenant-org-address
//
// `<org>.<base>` is an organisation's front door. Signed out it is the
// organisation's mark and a way in; for somebody with several teams there it
// is the directory of those teams; and for somebody with exactly one it is
// that team — the app opens at its named path under the organisation's name
// (docs/standards/team-hosts.md, "An organisation's address").
//
// The real admin on `acme.localhost`, which Chromium resolves to loopback and
// Vite admits, over answered HTTP: the sidebar-menus organisation, with the
// two host lookups and a UnlikeOtherAI sign-in laid over it. It needs the
// admin server and nothing else — no API, no database, no UnlikeOtherAI.
//
// It asserts what a picture cannot show: that the app is not mounted while a
// switch onto the team is still in flight, what that switch posts, that the
// address bar never leaves the organisation's address, and that a team picked
// from the directory opens at its path below the organisation's subdomain.

import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { ADMIN_PORT, ADMIN_URL, REPO_ROOT, chromiumPath } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'

const copy = JSON.parse(await readFile(resolve(REPO_ROOT, 'admin/src/i18n/locales/en-GB/auth.json'), 'utf8'))
const HOST = 'acme.localhost'
const ORIGIN = `http://${HOST}:${ADMIN_PORT}`
const OUTPUT = resolve(process.env.NESSIE_TENANT_PATH_EVIDENCE ?? resolve(REPO_ROOT, 'tmp', 'tenant-path-ui'))

const ORGANISATION = {
  externalOrgId: 'uoa-org-acme', name: 'Acme', slug: 'acme', iconUrl: null, theme: null,
}
const GENERAL = { organizationId: ORGANISATION.externalOrgId, teamId: 'uoa-team-general', label: 'General', orgName: 'Acme',
  orgSlug: 'acme', teamSlug: 'general' }
const DESIGN = { organizationId: ORGANISATION.externalOrgId, teamId: 'uoa-team-design', label: 'Design', orgName: 'Acme' }
const ELSEWHERE = { organizationId: 'uoa-org-other', teamId: 'uoa-team-elsewhere', label: 'Elsewhere', orgName: 'Other' }
const GENERAL_IDS = { externalOrgId: GENERAL.organizationId, externalTeamId: GENERAL.teamId }
const DESIGN_ORIGIN = `${ORIGIN}/design`
// The local team a switch lands the session in. It differs from the fixture's
// own, as it does for any real switch between teams.
const SWITCHED_LOCAL_TEAM = '6f0f3c1e-5b7a-4c2d-9e1f-2a4b6c8d0e12'

const VIEWPORTS = {
  desktop: { hasTouch: false, height: 800, width: 1280 },
  phone: { hasTouch: true, height: 844, width: 390 },
}

const SHELL = '.admin-shell'
const signIn = (page) => page.getByRole('button', { name: 'Sign in' })
const tile = (page, name) => page.getByRole('button', { name })

/**
 * `teams`: what UnlikeOtherAI says this person belongs to, with the one their
 * session is on marked. `hostTeam`: what `/api/hosts/team` answers for the
 * organisation's address — the server's reading of that same list.
 */
const SCENARIOS = [
  {
    name: 'signed-out',
    path: '/',
    teams: null,
    hostTeam: null,
    check: async ({ page, world }) => {
      await signIn(page).waitFor()
      await page.locator('.signin-page').waitFor()
      const headline = await page.locator('h1.signin-title').innerText()
      assert.ok(Object.values(copy.surface.headlines).includes(headline), 'the title is approved local copy')
      assert.equal(await page.locator('.signin-page').evaluate(node => getComputedStyle(node).backgroundColor),
        'rgb(255, 255, 255)')
      assert.equal(await page.locator('.signin-wordmark img').getAttribute('src'), '/icon-1024.png')
      await page.getByText('Acme', { exact: true }).first().waitFor()
      assert.equal(await page.locator(SHELL).count(), 0, 'the app must not mount for nobody')
      assert.deepEqual(world.teamAsks, [], 'nobody is signed in, so no team is asked for')
    },
  },
  {
    name: 'one-team',
    path: '/',
    teams: [{ ...GENERAL, active: true }, ELSEWHERE],
    hostTeam: GENERAL_IDS,
    check: async ({ page, world }) => {
      await page.locator(SHELL).waitFor()
      assert.equal(new URL(page.url()).host, `${HOST}:${ADMIN_PORT}`, 'the address stays the organisation\'s')
      assert.deepEqual(world.bootTeamAsks, [HOST], 'boot verifies the root membership')
      assert.deepEqual(world.teamAsks, [HOST], 'the new named path verifies its own membership')
      assert.match(new URL(page.url()).pathname, /^\/general\/channels(?:\/[^/]+)?$/)
      assert.deepEqual(world.switches, [], 'already on that team: a second switch races the refresh')
      assert.equal(await signIn(page).count(), 0)
    },
  },
  {
    name: 'stale-bearer-public-host', path: '/general/channels',
    teams: [{ ...GENERAL, active: true }], hostTeam: GENERAL_IDS,
    rejectAuthenticatedHostResolve: true,
    check: async ({ page }) => {
      await page.locator(SHELL).waitFor()
      assert.equal(await page.getByRole('alert').count(), 0)
    },
  },
  {
    name: 'one-team-deep-link',
    path: `/general/channels/${ids.announcements}`,
    teams: [{ ...GENERAL, active: true }],
    hostTeam: GENERAL_IDS,
    check: async ({ page }) => {
      await page.locator(SHELL).waitFor()
      const url = new URL(page.url())
      assert.equal(url.host, `${HOST}:${ADMIN_PORT}`)
      assert.equal(url.pathname, `/general/channels/${ids.announcements}`, 'a link on the organisation\'s address opens what it names')
    },
  },
  {
    name: 'several-teams',
    path: '/',
    teams: [{ ...GENERAL, active: true }, DESIGN],
    hostTeam: null,
    check: async ({ page, world }) => {
      await tile(page, 'General').waitFor()
      await tile(page, 'Design').waitFor()
      assert.equal(await page.locator(SHELL).count(), 0, 'several teams: the directory, not one of them')
      assert.equal(await tile(page, 'Elsewhere').count(), 0)
      assert.deepEqual(world.teamAsks, [HOST])
    },
  },
  {
    // A team picked from the directory is entered at its own address. The
    // session moves to another team first, and the address has to be read as
    // that session: a lookup made as the one the page was drawn with is
    // refused before it is sent, which reads as "no address" and used to send
    // every such pick to the product's own origin.
    name: 'several-teams-opening-one',
    path: '/',
    teams: [{ ...GENERAL, active: true }, DESIGN],
    hostTeam: null,
    addresses: { [DESIGN.teamId]: DESIGN_ORIGIN },
    check: async ({ page, world }) => {
      await tile(page, 'Design').click()
      // Wherever the pick leaves for, it leaves at once: name the place it
      // went rather than wait out a navigation that is not coming.
      await page.waitForURL((url) => url.pathname === '/design/channels' && !url.hash, { timeout: 30_000 })
      assert.equal(
        page.url(),
        `${DESIGN_ORIGIN}/channels`,
        `a team picked here opens at its own address, not ${page.url()}`,
      )
      assert.deepEqual(world.switches, [{ organizationId: DESIGN.organizationId, teamId: DESIGN.teamId,
        browserHandoff: true }])
      assert.deepEqual(world.addressAsks, [DESIGN.teamId], 'the address of that team is asked for, once')
    },
  },
  {
    // The session arrives on a team in another organisation: the app may not
    // mount until it has been moved onto this one.
    name: 'one-team-arriving-from-elsewhere',
    path: '/',
    teams: [GENERAL, { ...ELSEWHERE, active: true }],
    hostTeam: GENERAL_IDS,
    holdSwitch: true,
    check: async ({ page, world }) => {
      await world.switchAsked
      assert.deepEqual(world.switches, [{ organizationId: GENERAL.organizationId, teamId: GENERAL.teamId }])
      assert.equal(await page.locator(SHELL).count(), 0, 'the app must not mount under a switch still in flight')
      assert.equal(await signIn(page).count(), 0)
      world.releaseSwitch()
      await page.locator(SHELL).waitFor()
      assert.equal(new URL(page.url()).host, `${HOST}:${ADMIN_PORT}`)
      assert.equal(world.switches.length, 1, 'one switch, not one per render')
    },
  },
]

SCENARIOS.push(
  {
    name: 'team-profile',
    path: `${process.env.NESSIE_TENANT_PATH_REVISION === 'before' ? '' : '/general'}/admin/teams/${ids.team}`,
    teams: [{ ...GENERAL, active: true }], hostTeam: GENERAL_IDS,
    check: async ({ page }) => {
      const address = process.env.NESSIE_TENANT_PATH_REVISION === 'before'
        ? 'general.acme.acme.localhost' : 'acme.localhost/general'
      await page.getByText(address, { exact: false }).waitFor()
    },
  },
  {
    name: 'same-org-tabs', path: '/general/channels',
    teams: [{ ...GENERAL, active: true }, DESIGN], hostTeam: null,
    check: async ({ page, world }) => {
      world.stage = 'first team'
      await page.locator(SHELL).waitFor()
      const other = await page.context().newPage()
      const otherFocus = await page.context().newCDPSession(other)
      await otherFocus.send('Emulation.setFocusEmulationEnabled', { enabled: false })
      await other.bringToFront()
      await other.routeWebSocket('**/api/activity*', (socket) => socket.onMessage(() => {}))
      world.stage = 'second team'
      await other.goto(`${ORIGIN}/design/channels`)
      await otherFocus.send('Emulation.setFocusEmulationEnabled', { enabled: false })
      await (await page.context().newCDPSession(page)).send('Emulation.setFocusEmulationEnabled', { enabled: false })
      await other.locator(SHELL).waitFor()
      assert.equal(world.switches.length, 1)
      world.stage = 'return to first team'
      await page.bringToFront()
      world.focus = await page.evaluate(() => ({ visible: document.visibilityState, focused: document.hasFocus() }))
      world.otherFocus = await other.evaluate(() => ({ focused: document.hasFocus() }))
      assert.equal(world.focus.focused, true)
      assert.equal(world.otherFocus.focused, false, 'the browser must exercise a real background tab')
      await page.locator(SHELL).waitFor()
      assert.deepEqual(world.switches.map((entry) => entry.teamId), [DESIGN.teamId, GENERAL.teamId])
      await page.waitForTimeout(1_000)
      assert.equal(world.switches.length, 2, 'a background tab cannot fight the foreground team')
      assert.match(new URL(page.url()).pathname, /^\/general\/channels(?:\/[^/]+)?$/)
      await other.close()
    },
  },
  {
    name: 'public-host-wait-recovery', path: `/general/channels/${ids.announcements}?task=fixture-ticket`,
    teams: [{ ...ELSEWHERE, active: true }], hostTeam: GENERAL_IDS, publicHostHang: true,
    check: async ({ page, world }) => {
      await page.locator('.entry-stage [role="status"]').waitFor({ state: 'attached' })
      await page.clock.fastForward(30_100)
      await page.getByRole('alert').waitFor()
      await page.getByRole('button', { name: 'Try again' }).waitFor()
      // The refusal has replaced the wait: the card that covered it is gone.
      await page.clock.fastForward(1_000)
      await page.locator('.entry-stage').waitFor({ state: 'detached' })
      assert.equal(await page.locator(SHELL).count(), 0, 'a stalled resolver cannot mount the previous team')
      assert.deepEqual(world.teamAsks, [])
      assert.equal(new URL(page.url()).search, '?task=fixture-ticket')
    },
  },
  {
    name: 'public-host-outage', path: `/general/channels/${ids.announcements}?task=fixture-ticket`,
    teams: [{ ...ELSEWHERE, active: true }], hostTeam: GENERAL_IDS, publicHostFailure: true,
    check: async ({ page, world }) => {
      await page.getByRole('alert').getByText('Your access could not be checked right now. Try again in a moment.').waitFor()
      assert.equal(await page.locator(SHELL).count(), 0, 'unverified host never renders the previous team')
      assert.deepEqual(world.teamAsks, [])
      await page.getByRole('button', { name: 'Try again' }).waitFor()
      assert.equal(new URL(page.url()).search, '?task=fixture-ticket')
    },
  },
  {
    name: 'one-team-lookup-recovery', path: `/general/channels/${ids.announcements}?task=fixture-ticket`,
    teams: [GENERAL, { ...ELSEWHERE, active: true }], hostTeam: GENERAL_IDS,
    hostTeamFailure: true, addresses: { [GENERAL.teamId]: ORIGIN + '/general' },
    check: async ({ page, world }) => {
      await page.getByRole('button', { name: 'Try again' }).click()
      await page.waitForURL(`${ORIGIN}/general/channels/${ids.announcements}?task=fixture-ticket`)
      await page.locator(SHELL).waitFor()
      assert.equal(new URL(page.url()).host, `${HOST}:${ADMIN_PORT}`)
      assert.equal(world.switches.length, 1)
      assert.deepEqual(world.addressAsks, [])
    },
  },
  {
    name: 'portal-switch-failure-retry', path: '/',
    teams: [{ ...GENERAL, active: true }, DESIGN], hostTeam: null,
    switchFailure: true, addresses: { [DESIGN.teamId]: DESIGN_ORIGIN },
    check: async ({ page, world }) => {
      await tile(page, 'Design').click()
      await page.getByRole('alert').getByText('Your access could not be checked right now. Try again in a moment.').waitFor()
      assert.equal(await page.locator(SHELL).count(), 0)
      assert.equal(page.url(), `${ORIGIN}/`)
      assert.equal(await tile(page, 'Design').isEnabled(), true)
      await page.screenshot({ path: resolve(OUTPUT, `switch-failure-${page.viewportSize().width}.png`) })
      await tile(page, 'Design').click()
      await page.waitForURL(`${DESIGN_ORIGIN}/channels`)
      assert.equal(world.switches.length, 2)
    },
  },
  {
    name: 'portal-address-failure-retry', path: '/',
    teams: [{ ...GENERAL, active: true }, DESIGN], hostTeam: null,
    addressFailure: true, addresses: { [DESIGN.teamId]: DESIGN_ORIGIN },
    check: async ({ page, world }) => {
      await tile(page, 'Design').waitFor()
      const headline = await page.locator('h1.signin-title').innerText()
      await tile(page, 'Design').click()
      await page.getByRole('alert').waitFor()
      assert.equal(await page.locator('h1.signin-title').innerText(), headline, 'an appearance remount keeps the headline')
      assert.equal(page.url(), `${ORIGIN}/`, 'failed lookup must not open the canonical origin’s stale team')
      assert.equal(await page.locator(SHELL).count(), 0)
      await page.screenshot({ path: resolve(OUTPUT, `address-failure-${page.viewportSize().width}.png`) })
      await tile(page, 'Design').click()
      await page.waitForURL(`${DESIGN_ORIGIN}/channels`)
      assert.equal(world.switches.length, 1, 'an address retry must not rotate an already-switched session')
      assert.deepEqual(world.addressAsks, [DESIGN.teamId, DESIGN.teamId])
    },
  },
  {
    name: 'portal-no-address', path: '/',
    teams: [{ ...GENERAL, active: true }, DESIGN], hostTeam: null,
    check: async ({ page }) => {
      await tile(page, 'Design').click()
      await page.getByRole('alert').waitFor()
      assert.equal(page.url(), ORIGIN + '/')
      assert.equal(await page.locator(SHELL).count(), 0)
      assert.equal(await tile(page, 'Design').isEnabled(), true)
      assert.equal(await signIn(page).count(), 0, 'signing in cannot create a missing domain address')
    },
  },
)

const json = (route, data, status = 200) => route.fulfill({ json: { data }, status })

const openWorld = (scenario) => {
  const teams = scenario.teams?.map((team) => ({ ...team })) ?? []
  const world = { addressAsks: [], switches: [], teamAsks: [], bootTeamAsks: [],
    canonicalTeamIds: [], hostResolveAuthorizations: [] }
  let switched = false
  world.switchAsked = new Promise((asked) => { world.markSwitchAsked = asked })
  const released = new Promise((release) => { world.releaseSwitch = release })
  // The fixture's own account, signed in through UnlikeOtherAI. Kept so the
  // switch can answer with the same account on its new team.
  let account = null
  const signedIn = (held) => {
    account = held
    return {
      ...held,
      auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
      context: switched ? { ...held.context, teamId: SWITCHED_LOCAL_TEAM } : held.context,
      uoaTeams: teams.map((team) => ({ ...team, active: Boolean(team.active) })),
    }
  }
  const fixture = createSidebarMenuFixtures({ session: signedIn })
  const readTeam = (url, boot = false) => {
    ;(boot ? world.bootTeamAsks : world.teamAsks).push(url.searchParams.get('host'))
    if (scenario.hostTeamFailure && world.teamAsks.length + world.bootTeamAsks.length <= 2) {
      return { status: 503, error: { code: 'UOA_AUTHORIZATION_UNAVAILABLE', message: 'private upstream detail' } }
    }
    const slug = url.searchParams.get('team')
    const picked = slug === 'general' ? GENERAL : slug === 'design' ? DESIGN : null
    return { status: 200, data: { team: slug
      ? picked && teams.some((team) => team.teamId === picked.teamId)
        ? { externalOrgId: picked.organizationId, externalTeamId: picked.teamId } : null
      : scenario.hostTeam } }
  }

  world.respond = async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    if (path === '/api/auth/tenant-handoff') return json(route, { proof: 'tenant-org-address-handoff-fixture' })
    if (path === '/api/auth/refresh' && request.postDataJSON()?.handoff) {
      return json(route, { me: signedIn(account), token: 'tenant-org-address-handoff-session', accountSlot: null })
    }
    if (scenario.name === 'portal-no-address' && path === '/api/auth/providers') {
      return json(route, [{ providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI',
        enabled: true, autoRedirect: false }])
    }
    if (scenario.name === 'portal-no-address' && url.origin === ADMIN_URL && path === '/api/auth/me') {
      world.canonicalTeamIds.push(account.context.teamId)
      return json(route, { ...account,
        auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
        uoaTeams: [{ ...GENERAL, active: true }, DESIGN] })
    }
    if (path === '/api/hosts/resolve') {
      world.hostResolveAuthorizations.push(request.headers().authorization ?? null)
      if (scenario.rejectAuthenticatedHostResolve && request.headers().authorization) {
        return route.fulfill({ status: 401, json: {
          error: { code: 'AUTH_REQUIRED', message: 'Authentication required' },
        } })
      }
      if (scenario.publicHostHang) return
      if (scenario.publicHostFailure) return route.fulfill({ status: 503,
        json: { error: { code: 'UOA_AUTHORIZATION_UNAVAILABLE', message: 'private upstream detail' } } })
      return json(route, url.searchParams.get('host') === HOST
        ? { kind: 'organisation', organisation: ORGANISATION, signInOrigin: ADMIN_URL, teamHostBaseDomain: 'localhost' }
        : { kind: null })
    }
    if (path === '/api/hosts/team') {
      const answer = readTeam(url)
      return answer.error ? route.fulfill({ status: answer.status, json: { error: answer.error } })
        : json(route, answer.data)
    }
    if (scenario.name === 'team-profile' && path === '/api/teams') return json(route, [{
      id: ids.team, name: 'General', projectId: ids.delivery, callProvider: 'jitsi', memberCount: 3,
      externallyManaged: true, createdAt: '2026-10-01T00:00:00.000Z',
      callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false },
    }])
    if (path === '/api/hosts/address') {
      const teamId = url.searchParams.get('teamId')
      world.addressAsks.push(teamId)
      if (scenario.addressFailure && world.addressAsks.length === 1) return route.fulfill({ status: 503, json: { error: { code: 'UOA_AUTHORIZATION_UNAVAILABLE', message: 'private upstream detail' } } })
      return json(route, { url: scenario.name === 'portal-no-address' ? null
        : scenario.addresses?.[teamId] ?? (teamId === GENERAL.teamId ? ORIGIN + '/general' : null) })
    }
    if (scenario.teams === null && (path.startsWith('/api/auth/') || path === '/api/shell/boot')) {
      return route.fulfill({
        json: { error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' } },
        status: 401,
      })
    }
    if (path === '/api/shell/boot') {
      let me = fixture.me()
      if (scenario.name === 'portal-no-address' && url.origin === ADMIN_URL) {
        world.canonicalTeamIds.push(me.context.teamId)
        me = { ...me, uoaTeams: [{ ...GENERAL, active: true }, DESIGN] }
      }
      const boot = shellBootFixture(me)
      const answer = readTeam(url, true)
      if (answer.error) {
        delete boot.tenantTeam
        boot.refusals = { tenantTeam: { status: answer.status, ...answer.error } }
      } else boot.tenantTeam = answer.data
      return json(route, boot)
    }
    if (path === '/api/auth/uoa/team' && request.method() === 'POST') {
      const body = request.postDataJSON()
      world.switches.push(body)
      world.markSwitchAsked()
      if (scenario.switchFailure && world.switches.length === 1) return route.fulfill({ status: 503, json: { error: { code: 'UOA_AUTHORIZATION_UNAVAILABLE', message: 'private upstream detail' } } })
      if (scenario.holdSwitch) await released
      for (const team of teams) team.active = team.teamId === body.teamId
      switched = true
      return json(route, { me: signedIn(account), token: `tenant-org-address-switched-${world.switches.length}` })
    }
    return fixture.respond(route)
  }
  return world
}

const run = async (browser, viewportName, scenario) => {
  const viewport = VIEWPORTS[viewportName]
  const world = openWorld(scenario)
  const context = await browser.newContext({
    deviceScaleFactor: 2,
    hasTouch: viewport.hasTouch,
    locale: 'en-GB',
    viewport: { height: viewport.height, width: viewport.width },
  })
  if (scenario.teams !== null) {
    await context.addInitScript(() => {
      if (!window.localStorage.getItem('nessie.admin.token')) {
        window.localStorage.setItem('nessie.admin.token', 'tenant-org-address-fixture')
      }
    })
  }
  await context.route('**/api/**', world.respond)
  const page = await context.newPage()
  const focus = await context.newCDPSession(page)
  await focus.send('Emulation.setFocusEmulationEnabled', { enabled: false })
  await page.bringToFront()
  if (scenario.publicHostHang) await page.clock.install()
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(300_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)))
  // Not a failure by itself — the admin logs refused reads — but what a page
  // that never drew its screen said is the first thing to read.
  const said = []
  page.on('console', (message) => {
    if (message.type() === 'error') said.push(message.text().slice(0, 200))
  })
  await page.routeWebSocket('**/api/activity*', (socket) => socket.onMessage(() => {}))
  const directory = resolve(OUTPUT, viewportName)
  await mkdir(directory, { recursive: true })
  try {
    await page.goto(`${ORIGIN}${scenario.path}`, { waitUntil: 'domcontentloaded' })
    await scenario.check({ page, world })
    assert.ok(world.hostResolveAuthorizations.every((authorization) => authorization === null),
      'public host resolution must not send a saved bearer')
    if (!scenario.leaves) {
      // Let the screen finish arriving before it is photographed.
      await page.waitForTimeout(1_200)
      assert.deepEqual(errors, [], 'the page threw')
      await page.screenshot({ path: resolve(directory, `${scenario.name}.png`) })
    }
  } catch (error) {
    await page.screenshot({ path: resolve(directory, `${scenario.name}.failed.png`) }).catch(() => {})
    // A page that threw usually explains a control that never arrived.
    const threw = errors.length ? ` — the page threw: ${errors.slice(0, 3).join(' | ')}` : ''
    const logged = said.length ? ` — its console said: ${said.slice(0, 3).join(' | ')}` : ''
    const stage = scenario.name === 'same-org-tabs' ? ` — ${JSON.stringify(world)}` : ''
    throw new Error(
      `${viewportName} · ${scenario.name}: ${error instanceof Error ? error.message : String(error)}${threw}${logged}${stage}`,
    )
  } finally {
    await context.close()
  }
}

const only = process.env.TENANT_ORG_ADDRESS_ONLY?.split(',').map((name) => name.trim()).filter(Boolean)

const admin = await startAdmin()
// Headless shell treats every tab as focused. Full Chromium with focus
// emulation disabled exercises the real foreground/background boundary.
const browser = withShellBoot(await chromium.launch({ headless: true, channel: 'chromium',
  ...(chromiumPath() ? { executablePath: chromiumPath() } : {}) }))
let failed = 0
try {
  for (const viewportName of Object.keys(VIEWPORTS)) {
    for (const scenario of SCENARIOS) {
      if (only?.length && !only.includes(scenario.name)) continue
      try {
        await run(browser, viewportName, scenario)
        console.log(`ok    ${viewportName} · ${scenario.name}`)
      } catch (error) {
        failed += 1
        console.error(`FAIL  ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
console.log(failed ? `${failed} failed` : `all passed; pictures in ${OUTPUT}`)
process.exit(failed ? 1 : 0)
