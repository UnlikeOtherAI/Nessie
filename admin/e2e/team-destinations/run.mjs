#!/usr/bin/env node
// Real router/forms with entitled teams deliberately ordered before the active
// team. Every mutation is intercepted: no provider or database writes occur.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'
import { createMailFixtures } from '../connected-mail/fixtures.mjs'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { createOnboardingFixtures } from '../mailbox-onboarding/fixtures.mjs'
import { metaIds, sessionPages, sessionTeams } from '../comms/meta-fixtures.mjs'

const shots = process.env.TEAM_DESTINATION_SHOTS_DIR
  || join(homedir(), '.nessie', 'testing', 'team-destinations', 'screenshots')
const json = (route, data) => route.fulfill({
  body: JSON.stringify({ data }), contentType: 'application/json', status: 200,
})

const respondAsAccount = (fixture, route, request, userId) => fixture.respond({
  fulfill: (options) => {
    const response = JSON.parse(options.body)
    response.data.user.id = userId
    return route.fulfill({ ...options, body: JSON.stringify(response) })
  },
}, request)

// Exercise the shell's existing back/forward-cache session reconciliation
// without navigating away from the draft. The team stays the same.
const reconcileAccount = async (page) => {
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === '/api/auth/me'),
    page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))),
  ])
}

const newPage = async (browser, respond, width) => {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'team-destinations-fixture-token')
    class QuietWebSocket extends EventTarget {
      static OPEN = 1
      readyState = 1
      close() {}
      send() {}
    }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', respond)
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.setDefaultNavigationTimeout(120_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  return { page, close: async () => { assert.deepEqual(errors, []); await context.close() } }
}

const shot = async (page, name) => {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

const crm = async (browser, width) => {
  const fixture = createCommsFixtures()
  let activeAvailable = true
  let canConfigure = true
  let switchedAccount = false
  const saves = []
  const team = (id, name) => ({ id, name, canConfigure, externalOrgId: 'org-fixture', externalTeamId: id })
  const authority = (teamId, provider) => ({ teamId, provider, externalOrgId: 'org-fixture', externalTeamId: teamId,
    providerAccountId: null, objectType: 'person', displayNameAttribute: 'name', emailAttribute: null, phoneAttribute: null })
  const h = await newPage(browser, async (route, request) => {
    const { pathname } = new URL(request.url())
    if (pathname === '/api/auth/me' && switchedAccount) {
      return respondAsAccount(fixture, route, request, fixture.ids.colleague)
    }
    if (pathname === '/api/comms/crm-authorities') return json(route, {
      catalogEntryId: fixture.ids.endpoint, deepCrmAvailable: true,
      teams: [team(fixture.ids.otherTeam, 'Other team'), ...(activeAvailable ? [team(fixture.ids.team, 'Active team')] : [])],
      authorities: [authority(fixture.ids.otherTeam, 'deepcrm'), authority(fixture.ids.team, 'hubspot')],
    })
    if (pathname.startsWith('/api/comms/crm-authorities/') && request.method() === 'PUT') {
      saves.push({ pathname, body: request.postDataJSON() })
      return json(route, { teamId: fixture.ids.team, provider: 'hubspot' })
    }
    return fixture.respond(route, request)
  }, width)
  try {
    await h.page.goto(`${adminUrl}/comms/crm-settings?team=${fixture.ids.otherTeam}`)
    const connect = h.page.getByRole('button', { name: 'Connect HubSpot', exact: true })
    await connect.waitFor()
    assert.equal(await h.page.getByRole('combobox', { name: 'Team', exact: true }).count(), 0)
    assert.equal(await h.page.getByRole('radio', { name: 'HubSpot' }).isChecked(), true,
      'CRM rendered the first entitled team rather than the authenticated team')
    await h.page.getByLabel('HubSpot private app token').fill('fixture-only-token')
    await h.page.getByRole('checkbox').check()
    switchedAccount = true
    await reconcileAccount(h.page)
    await h.page.waitForFunction(() => document.querySelector('input[type="password"]')?.value === '')
    assert.equal(await h.page.getByRole('checkbox').isChecked(), false,
      'Another account inherited the CRM credential confirmation')
    await h.page.getByRole('radio', { name: 'HubSpot' }).check()
    await h.page.locator('input[type="password"]').waitFor({ timeout: 5_000 }).catch(async (error) => {
      const state = await h.page.evaluate(() => ({
        body: document.body.innerText,
        providers: [...document.querySelectorAll('input[name="crm-provider"]')]
          .map((radio) => ({ checked: radio.checked, value: radio.value })),
      }))
      throw new Error(`${error.message}\nCRM state after account switch: ${JSON.stringify(state)}`)
    })
    await h.page.getByLabel('HubSpot private app token').fill('fixture-only-token')
    await h.page.getByRole('checkbox').check()
    await connect.click()
    await h.page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    assert.equal(saves.length, 1)
    assert.equal(saves[0].pathname, `/api/comms/crm-authorities/${fixture.ids.team}`)
    await shot(h.page, `crm-active-${width}`)
    canConfigure = false
    await h.page.reload()
    await h.page.getByText('A team owner or admin chooses where records are kept.').waitFor()
    assert.equal(await connect.count(), 0)
    activeAvailable = false
    await h.page.reload()
    await h.page.getByText('The current team is not available. Switch teams and try again.').waitFor()
    assert.equal(await connect.count(), 0, 'CRM fell back to another entitled team')
    assert.equal(await h.page.getByRole('radio').count(), 0)
    await shot(h.page, `crm-unavailable-${width}`)
  } finally { await h.close() }
}

const meta = async (browser, width) => {
  const fixture = createCommsFixtures({ meta: true })
  fixture.meta.setSession({ status: 'authorized', pages: sessionPages.one, teams: [...sessionTeams.two].reverse() })
  const h = await newPage(browser, (route, request) => fixture.respond(route, request), width)
  try {
    const meResponse = h.page.waitForResponse((response) => new URL(response.url()).pathname === '/api/auth/me')
    await h.page.goto(`${adminUrl}/comms/accounts/connect?session=${metaIds.session}`)
    const me = await (await meResponse).json()
    await h.page.evaluate(({ session, me, teamId }) => {
      const scope = JSON.stringify([
        location.origin, me.data.user.id, me.data.context.organizationId, me.data.context.teamId,
      ])
      const key = `nessie.content.v1:${encodeURIComponent(scope)}:draft:comms-meta-connect:${session}`
      localStorage.setItem(key, JSON.stringify({
        ticks: { '100200300:instagram': false }, teamId, repliesEnabled: false,
      }))
    }, { session: metaIds.session, me, teamId: metaIds.teamSales })
    await h.page.reload()
    const connect = h.page.getByRole('button', { name: /^Connect \d+ channels?$/ })
    await connect.waitFor()
    assert.equal(await h.page.getByRole('checkbox', { name: /Instagram messages/ }).isChecked(), false)
    assert.equal(await h.page.getByRole('switch').isChecked(), false)
    await h.page.reload()
    await connect.waitFor()
    assert.equal(await h.page.getByRole('checkbox', { name: /Instagram messages/ }).isChecked(), false)
    assert.equal(await h.page.getByRole('combobox', { name: 'Team that answers' }).count(), 0)
    await shot(h.page, `meta-active-${width}`)
    await connect.click()
    await h.page.waitForURL(`**/comms/accounts/${metaIds.facebook}`)
    const completes = fixture.calls.filter((call) => call.pathname.endsWith('/complete'))
    const completion = JSON.parse(completes.at(-1).body)
    assert.equal(completion.teamId, metaIds.teamSupport, 'A legacy draft overrode the authenticated team')
    assert.equal(completion.repliesEnabled, false)
    assert.deepEqual(completion.selections, [{ pageId: '100200300', facebook: true, instagram: false }])
    fixture.meta.setSession({ status: 'authorized', pages: sessionPages.one, teams: [sessionTeams.two[1]] })
    await h.page.goto(`${adminUrl}/comms/accounts/connect?session=${metaIds.session}`)
    await h.page.getByText("You can't add channels to that team. Choose another team.").waitFor()
    assert.equal(await connect.count(), 0, 'Meta fell back to another available team')
    await shot(h.page, `meta-unavailable-${width}`)
  } finally { await h.close() }
}

const mailbox = async (browser, width) => {
  const fixture = createOnboardingFixtures()
  const active = '33333333-3333-4333-8333-333333333333'
  const selected = '33333333-3333-4333-8333-333333333334'
  const discovery = []
  const h = await newPage(browser, async (route, request) => {
    const { pathname } = new URL(request.url())
    if (pathname === '/api/teams') return json(route, [
      { id: active, name: 'Active team', viewerIsMember: true },
      { id: selected, name: 'Managed team', viewerIsMember: true },
    ])
    if (pathname === '/api/accounts') return json(route, { accounts: [] })
    if (pathname === '/api/settings/scoped') return json(route, { settings: [] })
    if (pathname === '/api/mailbox-connections/discover') discovery.push(request.postDataJSON())
    return fixture.respond(route, request)
  }, width)
  try {
    await h.page.goto(`${adminUrl}/admin/connections?scope=team:${selected}`)
    await h.page.getByRole('button', { name: 'Connect email' }).click()
    const dialog = h.page.getByRole('dialog', { name: 'Connect email' })
    await dialog.getByPlaceholder('name@company.com').fill('support@example.test')
    await dialog.getByRole('button', { name: 'Continue' }).click()
    await dialog.getByLabel('Password', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('combobox').count(), 0)
    assert.ok(discovery.length)
    assert.equal(discovery.at(-1).teamId, selected, 'The explicit Company connections scope was overwritten by the active team')
    await dialog.getByLabel('Password', { exact: true }).fill('fixture-only-password')
    await shot(h.page, `mailbox-explicit-scope-${width}`)
    await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.equal(fixture.connectAttempts.at(-1).teamId, selected)
    assert.equal(fixture.connectAttempts.at(-1).scope, 'team')
  } catch (error) {
    await shot(h.page, `mailbox-failed-${width}`)
    process.stderr.write(`${await h.page.locator('body').innerText()}\n`)
    throw error
  } finally { await h.close() }
}

const chatMailbox = async (browser, width) => {
  const shell = createMailFixtures()
  const mailboxFixture = createOnboardingFixtures()
  const discoveries = []
  let switchedAccount = false
  const h = await newPage(browser, async (route, request) => {
    const { pathname } = new URL(request.url())
    if (pathname === '/api/auth/me' && switchedAccount) {
      return respondAsAccount(shell, route, request, '66666666-6666-4666-8666-666666666667')
    }
    if (pathname === `/api/threads/${shell.ids.thread}/messages`) return json(route, [{
      content: 'Connect the shared mailbox for this team.', createdAt: '2026-09-30T00:00:00.000Z',
      id: '88888888-8888-4888-8888-888888888888', role: 'assistant', threadId: shell.ids.thread,
      metadata: { card: { kind: 'email_account_connect', scope: 'team' } },
    }])
    if (pathname.startsWith('/api/mailbox-connections') || pathname === '/api/comms/providers') {
      if (pathname.endsWith('/discover')) discoveries.push(request.postDataJSON())
      return mailboxFixture.respond(route, request)
    }
    return shell.respond(route, request)
  }, width)
  try {
    await h.page.goto(`${adminUrl}/channels/${shell.ids.channel}`)
    await h.page.getByRole('button', { name: 'Connect email' }).click()
    const dialog = h.page.getByRole('dialog', { name: 'Connect email' })
    await dialog.getByPlaceholder('name@company.com').fill('shared@example.test')
    await dialog.getByRole('button', { name: 'Continue' }).click()
    await dialog.getByLabel('Password', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('combobox').count(), 0)
    assert.equal(discoveries.at(-1).teamId, shell.ids.team)
    await dialog.getByLabel('Password', { exact: true }).fill('fixture-only-password')
    switchedAccount = true
    await reconcileAccount(h.page)
    await dialog.waitFor({ state: 'detached' })
    await h.page.getByRole('button', { name: 'Connect email' }).click()
    assert.equal(await dialog.getByPlaceholder('name@company.com').inputValue(), '',
      'Another account inherited the mailbox draft')
    await dialog.getByPlaceholder('name@company.com').fill('shared@example.test')
    await dialog.getByRole('button', { name: 'Continue' }).click()
    await dialog.getByLabel('Password', { exact: true }).waitFor()
    assert.equal(await dialog.getByLabel('Password', { exact: true }).inputValue(), '')
    await dialog.getByLabel('Password', { exact: true }).fill('fixture-only-password')
    await shot(h.page, `mailbox-current-team-${width}`)
    await dialog.getByRole('button', { name: 'Use advanced settings' }).click()
    await dialog.getByPlaceholder('imap.example.com').waitFor()
    assert.equal(await dialog.getByRole('combobox', { name: /team/i }).count(), 0)
    await shot(h.page, `mailbox-current-team-advanced-${width}`)
    await dialog.getByRole('button', { name: 'Back', exact: true }).click()
    await dialog.getByRole('button', { name: 'Continue' }).click()
    await dialog.getByLabel('Password', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.equal(mailboxFixture.connectAttempts.at(-1).teamId, shell.ids.team)
  } finally { await h.close() }
}

await mkdir(shots, { recursive: true })
const server = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  for (const width of [1280, 390]) {
    await crm(browser, width)
    await meta(browser, width)
    await mailbox(browser, width)
    await chatMailbox(browser, width)
    process.stdout.write(`Team destination flows passed at ${width}px.\n`)
  }
  process.stdout.write(`Screenshots: ${shots}\n`)
} finally {
  await browser.close()
  await server.stop()
}
