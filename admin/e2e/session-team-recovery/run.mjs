import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'

const shots = resolve(process.env.NESSIE_SESSION_TEAM_EVIDENCE ?? '/tmp/nessie-session-team-evidence')
const source = '11111111-1111-4111-8111-111111111111'
const successor = '22222222-2222-4222-8222-222222222222'
const fixtureExpiry = Math.floor(Date.now() / 1000) + 3600
const jwt = (team) => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({
  exp: fixtureExpiry, team,
})).toString('base64url')}.fixture`
const me = (team) => ({
  auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
  context: { bootstrapMode: false, organizationId: '33333333-3333-4333-8333-333333333333',
    projectId: '44444444-4444-4444-8444-444444444444', teamId: team },
  session: { issuedAt: new Date().toISOString(), sessionId: `session-${team}` },
  user: { displayName: 'Fixture member', email: 'fixture@example.test',
    id: '55555555-5555-4555-8555-555555555555', roleIds: ['member'], superAdmin: false },
})

await mkdir(shots, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await context.addInitScript((token) => {
    if (localStorage.getItem('nessie.admin.token')) return
    localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token }))
    localStorage.setItem('nessie.admin.token', token)
  }, jwt(source))
  let serverTeam = source
  let releaseOldRead
  const oldRead = new Promise((resolve) => { releaseOldRead = resolve })
  let heldOldRead = false
  await context.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const token = request.headers().authorization?.replace(/^Bearer /, '')
    const requestTeam = token === jwt(successor) ? successor : source
    const reply = (data, status = 200) => route.fulfill({ status, json: { data } })
    if (path === '/api/auth/me') return reply(me(requestTeam))
    if (path === '/api/shell/boot') return reply(shellBootFixture(me(requestTeam)))
    if (path === '/api/auth/uoa/team') {
      serverTeam = successor
      return reply({ token: jwt(serverTeam), me: me(serverTeam) })
    }
    if (path === '/api/auth/refresh') return reply({ token: jwt(serverTeam), me: me(serverTeam) })
    if (path === '/api/team-data') {
      if (new URL(request.url()).searchParams.get('tab') === 'b' && !heldOldRead && requestTeam === source) {
        heldOldRead = true
        await oldRead
      }
      return reply({ team: requestTeam })
    }
    return reply(null)
  })
  const a = await context.newPage()
  const b = await context.newPage()
  const pageErrors = []
  b.on('pageerror', (error) => { pageErrors.push(error.message) })
  a.setDefaultNavigationTimeout(120_000)
  b.setDefaultNavigationTimeout(120_000)
  await a.goto(`${ADMIN_URL}/e2e/session-team-recovery/index.html?tab=a`)
  await b.goto(`${ADMIN_URL}/e2e/session-team-recovery/index.html?tab=b`)
  await a.getByTestId('team-name').getByText(source).waitFor()
  await b.getByTestId('team-name').getByText(source).waitFor()
  await b.evaluate(() => {
    window.__teamStorageEvents = 0
    window.addEventListener('storage', (event) => {
      if (event.key === 'nessie.admin.token') window.__teamStorageEvents += 1
    })
  })
  await a.getByRole('button', { name: 'Switch to KiloMayo' }).click()
  await a.getByTestId('team-name').getByText(successor).waitFor()
  releaseOldRead()
  try {
    await b.getByTestId('team-name').getByText(successor).waitFor({ timeout: 5000 })
  } catch (error) {
    const state = await b.evaluate((successorToken) => ({
      events: window.__teamStorageEvents,
      tokenUpdated: localStorage.getItem('nessie.admin.token') === successorToken,
      text: document.body.innerText,
    }), jwt(successor))
    console.error(JSON.stringify({ state, pageErrors }))
    throw error
  }
  await b.getByTestId('team-data').getByText(successor).waitFor()
  assert.equal(await b.getByTestId('session-state').innerText(), 'authenticated')
  await b.screenshot({ path: resolve(shots, 'second-tab-reconciled.png'), fullPage: true })
  await b.reload()
  await b.getByTestId('team-name').getByText(successor).waitFor()
  await b.setViewportSize({ width: 390, height: 844 })
  assert.equal(await b.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await b.screenshot({ path: resolve(shots, 'second-tab-reconciled-phone.png'), fullPage: true })
  await context.close()
  console.log(`Two-tab team recovery passed; evidence: ${shots}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
