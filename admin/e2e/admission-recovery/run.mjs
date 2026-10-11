#!/usr/bin/env node
// Request-admission recovery, walked in the real admin against the real API.
//
//   DATABASE_URL=… NAV_E2E_API_PORT=… NAV_E2E_ADMIN_PORT=… \
//     pnpm --filter @nessie/admin test:e2e:admission-recovery
//
// The API's request admission refuses a bearer before any route runs
// (api/src/services/request-admission.ts). Unanswered, one refusal failed every
// call of a production session silently until a reload. A member signs in
// through the real sign-in screen, and then:
//
//   1. UnlikeOtherAI refuses the bearer mid-session; one renewal cures it.
//   2. The same refusal meets the startup /api/auth/me after a reload.
//   3. UnlikeOtherAI refuses the renewal too; the sign-in screen says why.
//   4. The renewed bearer is refused as well: one renewal, then the sign-in
//      screen with nothing retrying behind it.
//   5. Their organisation membership is deactivated — the real admission, with
//      the write UOA's membership projection makes: no renewal, the screen says
//      so, and once reactivated signing in again brings them back.
//   6. UnlikeOtherAI no longer holds their membership: no renewal, said plainly.
//
// No refusal screen offers "Continue as" for the sign-in it just refused; each
// way back is signing in again.
//
// UnlikeOtherAI is not reachable from a local stack, so its refusals are the
// admission's exact 403 envelope, answered at the browser for the bearer
// requests a case refuses; every other request reaches the real API. Evidence
// lands in e2e/screenshots/admission-recovery/.

import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'

import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

const SHOTS = resolve(REPO_ROOT, 'e2e', 'screenshots', 'admission-recovery')
const QUIET_MS = 5_000
const SERVER_MESSAGES = {
  ORGANIZATION_MEMBERSHIP_REQUIRED: 'Your membership of this organisation is no longer held by UnlikeOtherAI',
  UOA_ACCESS_REVOKED: 'Sign in with UnlikeOtherAI to verify your current access.',
}
const NOTES = {
  deactivated: 'Your access to this organisation has been turned off.',
  membership: 'no longer has you as a member of this organisation',
  unverified: 'couldn’t confirm your access to this team',
}
const SHELL = '[data-phone-navigation-viewport] [data-phone-navigation-layer="current"]'

const failures = []
const check = (condition, message) => {
  if (condition) console.log(`  ✔ ${message}`)
  else {
    console.log(`  ✖ ${message}`)
    failures.push(message)
  }
}

// The admin runs on this run's own port, which local mode's built-in origins
// do not name: sign-in and renewal would be refused as ORIGIN_FORBIDDEN.
process.env.NESSIE_ADMIN_ORIGIN = ADMIN_URL
// Every case signs in or renews from one address, and the limiter's buckets
// live in the database, so back-to-back runs would otherwise meet a 429.
process.env.NESSIE_RATE_LIMIT_LOGIN_IP_MAX ??= '200'
process.env.NESSIE_RATE_LIMIT_REFRESH_IP_MAX ??= '200'

const api = await startApi({ reuseExisting: false })
const admin = await startAdmin({ reuseExisting: false })
const prisma = new PrismaClient()
const browser = await launchBrowser()
let page = null
// The last API answers, for a failure dump: which bearer, what it got.
const trace = []
try {
  const seed = await seedTeam(api)
  const { context: { organizationId } } = await call('/api/auth/me', { token: seed.token })
  const suffix = Date.now().toString(36)
  const member = {
    displayName: `Admission member ${suffix}`,
    email: `admission-${suffix}@example.com`,
    password: `admission-${suffix}-password`,
  }
  const { id: memberId } = await call('/api/users', {
    body: { ...member, role: 'member' },
    method: 'POST',
    token: seed.token,
  })
  const setDeactivated = (deactivated) => prisma.organizationMember.update({
    data: { deactivatedAt: deactivated ? new Date() : null },
    where: { organizationId_userId: { organizationId, userId: memberId } },
  })

  // en-GB is the source catalogue the notes above are quoted from.
  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 800, width: 1280 } })
  page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(120_000)
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))

  // Every API request is counted; a case decides which bearers are refused and
  // whether the renewal is answered by the real API or refused as well.
  const traffic = { bearer: 0, refresh: 0 }
  let refuse = () => null
  let refreshRefusal = null
  await context.route('**/*', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!path.startsWith('/api/')) return route.continue()
    if (path === '/api/auth/refresh') {
      traffic.refresh += 1
      if (refreshRefusal) {
        return route.fulfill({ json: { error: refreshRefusal }, status: 401 })
      }
      return route.continue()
    }
    const bearer = request.headers().authorization?.replace(/^Bearer /u, '') ?? null
    if (!bearer) return route.continue()
    traffic.bearer += 1
    const code = refuse(bearer)
    if (!code) return route.continue()
    return route.fulfill({ json: { error: { code, message: SERVER_MESSAGES[code] } }, status: 403 })
  })

  // What each renewal got. A renewal that fails in transit (the tunnelled
  // database drops a connection now and then) is rightly retried by the next
  // refusal, so the rule is checked on the renewals the server answered.
  const renewals = []
  const answered = () => renewals.filter((status) => status === 200 || status === 401).length
  const renewalsSeen = () => `answered ${answered()} of ${renewals.join(',') || 'none'}`
  const reset = () => {
    renewals.length = 0
    traffic.bearer = 0
    traffic.refresh = 0
    refuse = () => null
    refreshRefusal = null
  }
  const currentBearer = () => page.evaluate(() => window.localStorage.getItem('nessie.admin.token'))
  // A bearer a renewal minted is on probation until the API first admits it
  // (request-admission.ts), so a case starts only once the current bearer has
  // been admitted — otherwise its refusal is rightly final without a renewal.
  const admitted = new Set()
  page.on('response', async (response) => {
    const path = new URL(response.url()).pathname
    if (!path.startsWith('/api/')) return
    const bearer = response.request().headers().authorization?.replace(/^Bearer /u, '')
    if (bearer && response.ok()) admitted.add(bearer)
    if (path === '/api/auth/refresh') renewals.push(response.status())
    const body = path.startsWith('/api/auth/') && !response.ok() ? await response.text().catch(() => '') : ''
    const who = bearer ? `…${bearer.slice(-6)}` : '-'
    trace.push(`${response.status()} ${response.request().method()} ${path} ${who} ${body}`)
    if (trace.length > 60) trace.shift()
  })
  const settled = async () => {
    const bearer = await currentBearer()
    const deadline = Date.now() + 60_000
    while (!admitted.has(bearer)) {
      if (Date.now() > deadline) throw new Error('the current bearer was never admitted')
      await page.waitForTimeout(250)
    }
  }
  const shot = async (name) => {
    await mkdir(SHOTS, { recursive: true })
    await page.screenshot({ fullPage: true, path: resolve(SHOTS, `${name}.png`) })
  }
  const visit = (path) => page.evaluate((next) => {
    window.history.pushState({}, '', next)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
  const signInNote = (text) => page.locator('.signin-notice[role="status"]', { hasText: text })
  // A cold dev server compiles the whole shell on its first visit.
  const inShell = async (timeout = 60_000) => {
    await page.locator(SHELL).first().waitFor({ timeout })
    return !page.url().includes('/login')
  }
  /** Nothing keeps calling with a bearer behind a sign-in screen. */
  const staysQuiet = async () => {
    const before = traffic.bearer
    await page.waitForTimeout(QUIET_MS)
    return traffic.bearer === before
  }
  const signIn = async (timeout) => {
    await page.getByLabel('Email', { exact: true }).fill(member.email)
    await page.getByLabel('Password', { exact: true }).fill(member.password)
    await page.getByRole('button', { exact: true, name: 'Sign in' }).click()
    return inShell(timeout)
  }
  /** Checked after staysQuiet, once the chooser has had its list. */
  const refusedSignInNotOffered = async () =>
    (await page.getByRole('button', { name: `Continue as ${member.email}` }).count()) === 0

  console.log('Sign in through the sign-in screen')
  await page.goto(`${ADMIN_URL}/login`, { waitUntil: 'domcontentloaded' })
  check(await signIn(240_000), 'the member is in the app')

  console.log('1. UnlikeOtherAI refuses the bearer mid-session')
  await settled()
  reset()
  let refused = await currentBearer()
  refuse = (bearer) => (bearer === refused ? 'UOA_ACCESS_REVOKED' : null)
  await visit('/projects')
  await page.waitForFunction((old) => window.localStorage.getItem('nessie.admin.token') !== old, refused)
  check(await inShell(), 'one renewal re-binds the session and the screen loads')
  check(answered() === 1, `exactly one renewal (${renewalsSeen()})`)
  await shot('01-renewed-mid-session')

  console.log('2. The refusal meets the startup session read')
  await settled()
  reset()
  refused = await currentBearer()
  refuse = (bearer) => (bearer === refused ? 'UOA_ACCESS_REVOKED' : null)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction((old) => window.localStorage.getItem('nessie.admin.token') !== old, refused)
  check(await inShell(), 'a reload with a refused bearer renews once and opens the app')
  check(answered() === 1, `exactly one renewal (${renewalsSeen()})`)

  console.log('3. UnlikeOtherAI refuses the renewal as well')
  await settled()
  reset()
  refuse = () => 'UOA_ACCESS_REVOKED'
  refreshRefusal = { code: 'REFRESH_REAUTH_REQUIRED', message: 'Sign in again to renew this UnlikeOtherAI session.' }
  await visit('/channels')
  await signInNote(NOTES.unverified).waitFor()
  check(page.url().includes('/login'), 'the sign-in screen replaces the app')
  check(answered() === 1, `one renewal was tried (${renewalsSeen()})`)
  check(await staysQuiet(), 'nothing retries behind the sign-in screen')
  check(await refusedSignInNotOffered(), 'the refused sign-in is not offered as Continue as …')
  await shot('03-renewal-refused')
  reset()
  check(await signIn(), 'signing in again opens the app')

  console.log('4. The renewed bearer is refused too')
  await settled()
  reset()
  refuse = () => 'UOA_ACCESS_REVOKED'
  await visit('/projects')
  await signInNote(NOTES.unverified).waitFor()
  check(answered() === 1, `one renewal, never a loop (${renewalsSeen()})`)
  check(await staysQuiet(), 'nothing retries behind the sign-in screen')
  check(answered() === 1, `and no renewal after it (${renewalsSeen()})`)
  check(await refusedSignInNotOffered(), 'the refused sign-in is not offered as Continue as …')
  await shot('04-renewed-bearer-refused')
  reset()
  check(await signIn(), 'once UnlikeOtherAI admits them, signing in again opens the app')

  console.log('5. The organisation membership is deactivated (real admission)')
  await settled()
  reset()
  await setDeactivated(true)
  await visit('/projects')
  await signInNote(NOTES.deactivated).waitFor()
  check(traffic.refresh === 0, `no renewal is spent on a membership refusal (saw ${traffic.refresh})`)
  check(await staysQuiet(), 'nothing retries behind the sign-in screen')
  check(await refusedSignInNotOffered(), 'the refused sign-in is not offered as Continue as …')
  await shot('05-deactivated')
  await page.setViewportSize({ height: 844, width: 390 })
  check(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'the explanation fits a phone without sideways scrolling',
  )
  await shot('05-deactivated-phone')
  await page.setViewportSize({ height: 800, width: 1280 })
  await setDeactivated(false)
  reset()
  check(await signIn(), 'reactivated, signing in again opens the app')

  console.log('6. UnlikeOtherAI no longer holds the membership')
  await settled()
  reset()
  refuse = () => 'ORGANIZATION_MEMBERSHIP_REQUIRED'
  await visit('/channels')
  await signInNote(NOTES.membership).waitFor()
  check(traffic.refresh === 0, `no renewal is spent on a membership refusal (saw ${traffic.refresh})`)
  check(await staysQuiet(), 'nothing retries behind the sign-in screen')
  check(await refusedSignInNotOffered(), 'the refused sign-in is not offered as Continue as …')
  await shot('06-membership-ended')

  check(pageErrors.length === 0, `no page errors${pageErrors.length ? `: ${pageErrors.join(' | ')}` : ''}`)
  await context.close()
} catch (error) {
  // Where it stopped, as a person would have seen it.
  if (page && !page.isClosed()) {
    await mkdir(SHOTS, { recursive: true })
    await page.screenshot({ fullPage: true, path: resolve(SHOTS, 'failure.png') }).catch(() => undefined)
    const text = await page.locator('body').innerText().catch(() => '')
    const bearer = await page.evaluate(() => window.localStorage.getItem('nessie.admin.token')).catch(() => null)
    console.error(`stopped at ${page.url()} with bearer …${bearer?.slice(-6) ?? '-'}`)
    console.error(`API trace:\n${trace.join('\n')}`)
    console.error(text.slice(0, 600))
  }
  throw error
} finally {
  await browser.close()
  await prisma.$disconnect()
  await stopProcess(admin)
  await stopProcess(api)
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`)
  process.exit(1)
}
console.log(`\nAdmission recovery passed; evidence: ${SHOTS}`)
