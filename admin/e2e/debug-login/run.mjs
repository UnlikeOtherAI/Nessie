// Deterministic frontend flow proof. UOA/backend are mocked; API tests own server checks.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
const origin = process.env.DEBUG_LOGIN_ADMIN_URL || 'http://localhost:5575'
const canonicalOrigin = process.env.DEBUG_LOGIN_CANONICAL_ORIGIN || origin
const expectCanonicalRejection = process.env.DEBUG_LOGIN_EXPECT_CANONICAL_REJECTION === '1'
const shots = process.env.DEBUG_LOGIN_SCREENSHOTS || 'admin/e2e/screenshots/debug-login'
const captureScreenshots = process.env.DEBUG_LOGIN_CAPTURE_SCREENSHOTS !== '0'
const ids = { user: '88888888-8888-4888-8888-888888888888', org: '55555555-5555-4555-8555-555555555555',
  project: '66666666-6666-4666-8666-666666666666', team: '99999999-9999-4999-8999-999999999999' }
const me = { auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
  context: { bootstrapMode: false, channelId: null, organizationId: ids.org, projectId: ids.project, teamId: ids.team },
  session: { issuedAt: new Date().toISOString(), sessionId: 'source-session' },
  user: { superAdmin: true, displayName: 'Debug Test', email: 'debug@example.test', id: ids.user, roleIds: ['owner'], preferences: { fontScale: 'medium', language: 'en-GB', theme: 'nessie' } }, memberships: [{ organizationId: ids.org, role: 'owner', projects: [{ projectId: ids.project,
      teams: [{ teamId: ids.team, teamName: 'Debug Team' }] }] }],
  uoaTeams: [{ organizationId: 'uoa-org', teamId: 'uoa-team', localTeamId: ids.team, teamName: 'Debug Team', active: true }] }
const jwt = sid => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({ sid,
  sub: ids.user, org: ids.org, project: ids.project, team: ids.team, roles: ['owner'],
  iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+3600 })).toString('base64url')}.fixture`
const browser = await chromium.launch({ headless: true,
  executablePath: process.env.CHROMIUM_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
await mkdir(shots, { recursive: true })
let serial = 0
// The server envelope is opaque here; API tests exercise its authenticated bytes.
// Exceed the former 2 KiB import cap so both paste paths cover the new format.
const fixtureCode = () => `nessie-login-v1.${Buffer.alloc(1800, ++serial).toString('base64url')}`
const grants = new Map()
const slots = []
const pageErrors = []
const consoleErrors = []
const setup = async (authenticated, signedOutEarlier = false, holdRedemption = false) => {
  let releaseRedemption, startedRedemption
  const redemptionGate = new Promise(resolve => { releaseRedemption = resolve })
  const redemptionStarted = new Promise(resolve => { startedRedemption = resolve })
  if (!holdRedemption) releaseRedemption()
  const context = await browser.newContext({ viewport: { width: 1280, height: 844 },
    permissions: ['clipboard-read', 'clipboard-write'] })
  // The fence an earlier sign-out on this device left, set on the first document only.
  if (signedOutEarlier) await context.addInitScript(() => {
    if (sessionStorage.getItem('fence-seeded')) return
    sessionStorage.setItem('fence-seeded', '1')
    localStorage.setItem('nessie.admin.ambient-refresh-blocked', '1')
  })
  if (authenticated) await context.addInitScript(token => localStorage.setItem('nessie.admin.token', token), jwt('source-session'))
  let currentMe = authenticated ? me : null
  await context.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    const reply = (data, status=200) => route.fulfill({ status, json: { data } })
    if (path === '/api/hosts/resolve') return reply({ kind: null, signInOrigin: canonicalOrigin })
    if (path === '/api/auth/providers') return reply([{ providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI', enabled: true, autoRedirect: false }])
    if (path === '/api/auth/me/preferences') {
      currentMe = { ...currentMe, user: { ...currentMe.user,
        preferences: { ...currentMe.user.preferences, ...req.postDataJSON() } } }
      return reply(currentMe)
    }
    if (path === '/api/auth/accounts') return reply({ accounts: [] })
    if (path === '/api/auth/me') return currentMe ? reply(currentMe) : reply(null,401)
    if (path === '/api/auth/refresh') {
      if (req.headers()['x-nessie-account-slot'] === 'fedcba9876543210') {
        currentMe = { ...me, user: { ...me.user, id: '77777777-7777-4777-8777-777777777777' },
          session: { ...me.session, sessionId: 'other-session' } }
      }
      return currentMe ? reply({ token: jwt(currentMe.session.sessionId), me: currentMe }) : reply(null,401)
    }
    if (path === '/api/auth/debug-login/admin-issue') {
      const body = req.postDataJSON()
      if (body.previousToken) grants.delete(body.previousToken)
      const token = fixtureCode()
      grants.set(token,true)
      return reply({ url: canonicalOrigin, token, expiresIn: 1800 })
    }
    if (path === '/api/auth/debug-login/redeem') {
      const { token } = req.postDataJSON()
      if (!grants.has(token)) return route.fulfill({ status: 401, json: { error: { code: 'LOGIN_CODE_INVALID', message: 'Invalid code' } } })
      startedRedemption()
      await redemptionGate
      grants.delete(token)
      slots.push(req.headers()['x-nessie-account-slot'])
      currentMe = { ...me, user: { ...me.user, superAdmin: false },
        session: { ...me.session, sessionId: `recipient-${serial}` } }
      return reply({ token: jwt(currentMe.session.sessionId), me: currentMe })
    }
    if (path === '/api/organizations/current' || path === '/api/personal-assistant'
      || path === '/api/announcements/banner') return reply(null)
    if (path === '/api/direct-messages/unread') return reply({ items: [] })
    if (path === '/api/threads/activity') return reply({ hasMore: false, items: [], unreadTotal: 0 })
    if (path === '/api/news') return reply({ articles: [], notificationsMuted: false, unreadCount: 0 })
    if (path === '/api/alerts/summary') return reply({ assignedWork: { projects: {}, total: 0 },
      knowledge: { projects: {}, total: 0 }, unreadCount: 0 })
    if (path === '/api/announcements/unread') return reply({ unreadCount:0, notificationsMuted:false })
    if (path === '/api/teams') return reply([{id:ids.team,name:'Debug Team',projectId:ids.project,organizationId:ids.org}])
    if (path === '/api/projects') return reply([{id:ids.project,name:'Debug Project',teamId:ids.team,organizationId:ids.org}])
    if (path === '/api/preferences') return reply({})
    return reply([])
  })
  const page = await context.newPage()
  await page.routeWebSocket('**/api/activity*', socket => socket.onMessage(() => {}))
  page.on('pageerror', e => pageErrors.push(e.message))
  page.on('console', e => { if (e.type() === 'error') consoleErrors.push(e.text()) })
  return { context, page, releaseRedemption, redemptionStarted }
}
const openIssuer = async page => {
  await page.getByRole('button', { name: 'Account menu', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'One-off login code', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Account menu', exact: true }).click()
  await page.getByRole('button', { name: 'One-off login code', exact: true }).click()
  await page.getByRole('dialog').waitFor()
}
try {
  const source = await setup(true)
  await source.page.goto(`${origin}/e2e/debug-login/fixture.html`, { waitUntil: 'domcontentloaded' })
  await openIssuer(source.page)
  let dialog = source.page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Create code', exact: true }).click()
  await source.page.waitForFunction(() => document.querySelector('textarea')?.value.startsWith('{'))
  const before = JSON.parse(await dialog.getByRole('textbox').inputValue())
  await dialog.getByRole('button', { name: 'Renew', exact: true }).click()
  await source.page.waitForFunction(old => !document.querySelector('textarea')?.value.includes(old), before.token)
  const json = await dialog.getByRole('textbox').inputValue()
  const grant = JSON.parse(json)
  assert.deepEqual(Object.keys(grant).sort(), ['token','url'])
  assert.equal(grants.has(before.token),false)
  await dialog.getByRole('button', { name: 'Copy to clipboard', exact:true }).click()
  // Windows hands the clipboard text back with CRLF line endings.
  assert.equal((await source.page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n'),json)
  // The button confirms the copy, then returns to its resting label.
  await dialog.getByRole('button', { name: 'Copied', exact:true }).waitFor()
  if (captureScreenshots) await source.page.screenshot({ path: `${shots}/admin-code.png`, fullPage: true })
  await dialog.getByRole('button', { name: 'Copy to clipboard', exact:true }).waitFor({ timeout: 4000 })
  await dialog.getByRole('button', { name: 'Cancel', exact:true }).click()
  await source.page.getByRole('button', { name: 'Switch account', exact:true }).click()
  await source.page.getByText('other-session', { exact: true }).waitFor()
  await openIssuer(source.page)
  assert.equal(await source.page.getByRole('dialog').getByRole('textbox').inputValue(), '')
  await source.context.close()
  for (const raw of [expectCanonicalRejection ? grant.token : json, fixtureCode(),
    Buffer.alloc(32, ++serial).toString('base64url')]) {
    if (!raw.startsWith('{')) grants.set(raw,true)
    const recipient = await setup(false, true)
    await recipient.page.goto(`${origin}/e2e/debug-login/fixture.html`, { waitUntil: 'domcontentloaded' })
    await recipient.page.getByRole('button',{name:'One-off login code',exact:true}).click()
    dialog = recipient.page.getByRole('dialog')
    await dialog.getByRole('textbox').fill(raw)
    if (captureScreenshots) await recipient.page.screenshot({path:`${shots}/login-${raw.startsWith('{')?'json':'code'}.png`})
    await dialog.getByRole('button',{name:'Sign in',exact:true}).click()
    await recipient.page.waitForURL('**/channels')
    const stored = await recipient.page.evaluate(() => ({ token:localStorage.getItem('nessie.admin.token'),
      mode:localStorage.getItem('nessie.admin.token-mode') }))
    assert.notEqual(stored.token,jwt('source-session'))
    assert.ok(slots.at(-1))
    assert.equal(JSON.parse(stored.mode).mode, 'renewable')
    // The code is a sign-in, so it clears the fence: the next page load
    // restores the session instead of waiting behind it.
    assert.equal(await recipient.page.evaluate(() => localStorage.getItem('nessie.admin.ambient-refresh-blocked')), null)
    await recipient.page.reload({ waitUntil: 'domcontentloaded' })
    await recipient.page.getByRole('button', { name: 'Account menu', exact: true }).waitFor()
    await recipient.context.close()
  }
  assert.notEqual(slots[0], slots[1])
  const replay = await setup(false)
  await replay.page.goto(`${origin}/e2e/debug-login/fixture.html`)
  await replay.page.getByRole('button',{name:'One-off login code',exact:true}).click()
  dialog = replay.page.getByRole('dialog')
  await dialog.getByRole('textbox').fill(grant.token)
  await dialog.getByRole('button',{name:'Sign in',exact:true}).click()
  await dialog.getByRole('alert').waitFor()
  if (captureScreenshots) await replay.page.screenshot({path:`${shots}/replay.png`})
  await replay.context.close()
  for (const width of [390, 1280]) {
    const recipient = await setup(false, true, true)
    await recipient.page.setViewportSize({ width, height: 844 })
    await recipient.page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded' })
    const open = recipient.page.getByRole('button', { name: 'One-off login code', exact: true })
    await open.waitFor()
    if (captureScreenshots) await recipient.page.screenshot({ path: `${shots}/canonical-entry-${width}.png` })
    await open.click()
    const form = recipient.page.getByRole('dialog')
    await form.waitFor()
    if (captureScreenshots) await recipient.page.screenshot({ path: `${shots}/canonical-empty-${width}.png` })
    const token = fixtureCode()
    grants.set(token, true)
    await form.getByRole('textbox').fill(JSON.stringify({ url: 'https://foreign.example', token }, null, 2))
    await form.getByRole('button', { name: 'Sign in', exact: true }).click()
    await form.getByRole('alert').waitFor()
    if (captureScreenshots) await recipient.page.screenshot({ path: `${shots}/canonical-wrong-server-${width}.png` })
    assert.equal(grants.has(token), true)
    await form.getByRole('textbox').fill(JSON.stringify({ url: canonicalOrigin, token }, null, 2))
    if (captureScreenshots) await recipient.page.screenshot({ path: `${shots}/canonical-pasted-${width}.png` })
    await form.getByRole('button', { name: 'Sign in', exact: true }).click()
    if (expectCanonicalRejection) {
      await form.getByRole('alert').waitFor()
      if (captureScreenshots) await recipient.page.screenshot({ path: `${shots}/canonical-result-${width}.png` })
      assert.equal(grants.has(token), true)
      await form.getByRole('textbox').fill(token)
      await form.getByRole('button', { name: 'Sign in', exact: true }).click()
    }
    await recipient.redemptionStarted
    if (captureScreenshots) await recipient.page.screenshot({ path: `${shots}/canonical-pending-${width}.png` })
    recipient.releaseRedemption()
    await recipient.page.waitForURL('**/channels')
    await recipient.page.getByRole('button', { name: 'Account menu', exact: true }).waitFor()
    if (captureScreenshots) await recipient.page.screenshot({ path: `${shots}/canonical-signed-in-${width}.png` })
    if (!expectCanonicalRejection) {
      if (captureScreenshots) await recipient.page.screenshot({ path: `${shots}/canonical-result-${width}.png` })
    }
    await recipient.context.close()
  }
  for (const width of [390,1280]) {
    const shell = await setup(true)
    await shell.page.setViewportSize({ width, height:844 })
    await shell.page.goto(`${origin}/channels`, { waitUntil:'domcontentloaded' })
    await shell.page.getByRole('button', { name:'Account menu', exact:true }).waitFor()
    assert.equal(await shell.page.getByRole('button', { name:'One-off login code', exact:true }).count(), 0)
    if (captureScreenshots) await shell.page.screenshot({ path:`${shots}/actual-shell-${width}.png` })
    await openIssuer(shell.page)
    await shell.page.getByRole('dialog').getByRole('button', { name:'Create code', exact:true }).click()
    await shell.page.waitForFunction(() => document.querySelector('textarea')?.value.startsWith('{'))
    if (captureScreenshots) await shell.page.screenshot({ path:`${shots}/actual-menu-code-${width}.png` })
    await shell.page.goto(`${origin}/admin/advanced/debug`, { waitUntil:'domcontentloaded' })
    await shell.page.getByRole('dialog').getByRole('button', { name:'Create code', exact:true }).click()
    await shell.page.waitForFunction(() => document.querySelector('textarea')?.value.startsWith('{'))
    if (captureScreenshots) await shell.page.screenshot({ path:`${shots}/actual-advanced-code-${width}.png` })
    await shell.context.close()
    const login = await setup(false)
    await login.page.setViewportSize({ width, height:844 })
    await login.page.goto(`${origin}/login`, { waitUntil:'domcontentloaded' })
    await login.page.getByRole('button', { name:'One-off login code', exact:true }).click()
    await login.page.getByRole('dialog').waitFor()
    if (captureScreenshots) await login.page.screenshot({ path:`${shots}/actual-login-${width}.png` })
    await login.context.close()
  }
  assert.deepEqual(pageErrors, [])
  assert.ok(consoleErrors.every(message => message.includes('401 (Unauthorized)')))
  await writeFile(`${shots}/browser-proof.json`, JSON.stringify({
    proofTier: 'Hot-reload frontend with deterministic HTTP/WebSocket fixtures; no live UOA or database',
    widths: [390, 1280], authenticatedFloatingIssuerCount: 0,
    actualAccountMenuIssuesCode: true, advancedPagePreserved: true,
    signedOutLoginImportPreserved: true, jsonAndBareCodeImport: true, opaqueEnvelopeAndLegacyCodeImport: true,
    renewalInvalidatesPreviousCode: true, copiedJsonHasOnlyUrlAndToken: true,
    recipientSlotsIndependent: true, replayRefused: true, accountSwitchClearsCode: true,
    canonicalOrigin, canonicalOriginAccepted: !expectCanonicalRejection,
    pageErrors, consoleErrors,
  }, null, 2))
  console.log('Debug menu browser flow passed at 390 px and 1280 px')
} finally { await browser.close() }
