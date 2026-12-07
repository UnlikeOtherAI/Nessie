import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

assert.ok(!process.env.CI && process.env.NODE_ENV !== 'production', 'Finance journey is local-only')
const database = new URL(process.env.DATABASE_URL)
assert.ok(['postgresql:', 'postgres:'].includes(database.protocol) && database.hostname === '127.0.0.1'
  && /^\/clients_finance_journey(?:_[a-z0-9]+)*$/.test(database.pathname), 'Use the isolated fixture database')
const port = Number(process.env.NESSIE_ADMIN_PORT)
assert.ok(Number.isInteger(port) && port > 1023 && port < 65536, 'Set the isolated admin port')
const origin = 'http://127.0.0.1:' + port
const output = resolve(process.env.FINANCE_EVIDENCE_DIR ?? '.artifacts/payslip-verification')
await mkdir(output, { recursive: true })

const require = createRequire(new URL('../../../api/package.json', import.meta.url))
const { PrismaClient } = require('@prisma/client')
const db = new PrismaClient()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const slips = '/api/finance/me/payslips'
const confirmation = slips + '/verification'
const emailCode = '179042'
const factorCode = '650318'

async function signedPage(context, doorway, clock = false) {
  const page = await context.newPage()
  page.setDefaultTimeout(90_000)
  if (clock) await page.clock.install()
  await page.goto(origin + '/api/finance-journey/' + doorway, { waitUntil: 'commit' })
  await page.waitForURL(origin + '/finance', { waitUntil: 'commit' })
  await page.locator('a[href="/finance"]').first().waitFor({ state: 'attached' })
  const token = await page.evaluate(() => localStorage.getItem('nessie.admin.token'))
  assert.ok(token, 'Fixture issued a signed session to this isolated context')
  const headers = { authorization: 'Bearer ' + token, origin }
  const profile = await page.request.get(origin + '/api/auth/me', { headers })
  assert.equal(profile.status(), 200)
  return { page, headers, user: (await profile.json()).data }
}

async function confirmWithUi(page, incorrectEmail) {
  const content = page.locator('main')
  await content.getByRole('button', { name: 'Send a code' }).click()
  const email = content.getByLabel('Six-digit code', { exact: true })
  const factor = content.getByLabel('Authenticator code', { exact: true })
  await email.fill(incorrectEmail ? '111111' : emailCode)
  await factor.fill(incorrectEmail ? factorCode : '111111')
  const failed = page.waitForResponse(response => new URL(response.url()).pathname === confirmation
    && response.request().postDataJSON()?.verification)
  await content.getByRole('button', { name: 'Confirm', exact: true }).click()
  assert.equal((await failed).status(), 403)
  await content.getByRole('alert').filter({ hasText: /confirmation failed/i }).waitFor()
  assert.equal(await content.getByText('Pay received', { exact: true }).count(), 0)
  await email.fill(emailCode)
  await factor.fill(factorCode)
  const verified = page.waitForResponse(response => new URL(response.url()).pathname === confirmation
    && response.request().postDataJSON()?.verification)
  await content.getByRole('button', { name: 'Confirm', exact: true }).click()
  assert.equal((await verified).status(), 200)
}

try {
  let expectedId
  const sessions = new Set()
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, hasTouch: viewport.width === 390, acceptDownloads: true })
    try {
      const desktop = viewport.width === 1280
      const { page, headers, user } = await signedPage(context, desktop ? 'employee' : 'employee-repeat', true)
      assert.ok(!sessions.has(user.session.sessionId), 'Separate browser sessions get separate proof')
      sessions.add(user.session.sessionId)
      const locked = await page.request.get(origin + slips, { headers })
      assert.equal(locked.status(), 200)
      assert.deepEqual((await locked.json()).data.rows, [])
      if (expectedId) assert.equal((await page.request.get(origin + slips + '/' + expectedId + '/detail', { headers })).status(), 403)
      await page.goto(origin + '/finance/live/me?tab=payslips', { waitUntil: 'commit' })
      await confirmWithUi(page, desktop)
      const content = page.locator('main')
      console.log(viewport.width + 'px: signed proof accepted')
      const row = content.getByRole('button', { name: /Oct 2026.*Oct 2026/ })
      await row.waitFor().catch(async error => {
        throw new Error(await content.innerText(), { cause: error })
      })
      await row.click()
      await page.waitForURL(url => /\/finance\/live\/me\/payslips\/[0-9a-f-]{36}$/.test(url.pathname))
      const id = new URL(page.url()).pathname.split('/').at(-1)
      assert.ok(id)
      if (expectedId) assert.equal(id, expectedId)
      expectedId = id
      const pay = content.getByRole('heading', { name: 'Pay received', exact: true })
      await pay.waitFor()
      console.log(viewport.width + 'px: verified synthetic document opened')
      const document = await content.innerText()
      assert.match(document, /Pay received[\s\S]*2,500\.00 GBP[\s\S]*Harbour Works Ltd/)
      assert.match(document, /Morgan Blake/)
      assert.match(document, /DEMO-104/)
      assert.match(document, /Salary/)
      assert.ok(!document.includes(id) && !document.includes('Synthetic October payroll'))
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: resolve(output, 'verified-payslip-' + viewport.width + '.png'), animations: 'disabled' })

      const scope = { organizationId: user.context.organizationId, teamId: user.context.teamId, actorId: user.user.id,
        resourceId: id, action: 'finance.payslip_download' }
      const before = await db.auditLog.count({ where: scope })
      const download = page.waitForEvent('download')
      await content.getByRole('button', { name: 'Download payslip', exact: true }).click()
      const file = await download
      assert.equal(file.suggestedFilename(), 'payslip-2026-10-01-to-2026-10-31.txt')
      const bytes = await readFile(await file.path(), 'utf8')
      assert.match(bytes, /Pay received  2500.00 GBP/)
      assert.ok(!bytes.includes(id) && !bytes.includes('Synthetic October payroll'))
      assert.equal(await db.auditLog.count({ where: { ...scope, outcome: 'success' } }), before + 1)

      await db.financePayslipVerification.update({ where: { sessionId: user.session.sessionId },
        data: { expiresAt: new Date(Date.now() - 1000) } })
      await page.clock.fastForward(5 * 60_000 + 1000)
      await pay.waitFor({ state: 'hidden' })
      await content.getByRole('button', { name: 'Send a code' }).waitFor()
      assert.equal((await page.request.get(origin + slips + '/' + id + '/detail', { headers })).status(), 403)
      assert.equal((await page.request.get(origin + slips + '/' + id, { headers })).status(), 403)
      assert.equal(await db.auditLog.count({ where: { ...scope, outcome: 'success' } }), before + 1)
      console.log(viewport.width + 'px: issued payslip, wrong factor, download audit and expired proof verified')
    } finally { await context.close() }
  }

  const operator = await browser.newContext()
  try {
    const { page, headers } = await signedPage(operator, 'start')
    const start = await page.request.post(origin + confirmation, { headers, data: {} })
    assert.equal(start.status(), 200)
    const { challengeId, twoFactorRequired } = (await start.json()).data
    assert.equal(twoFactorRequired, false)
    const proof = await page.request.post(origin + confirmation, { headers, data: { verification: {
      challengeId, code: emailCode,
    } } })
    assert.equal(proof.status(), 200)
    assert.equal((await page.request.get(origin + slips + '/' + expectedId + '/detail', { headers })).status(), 404)
    assert.equal((await page.request.get(origin + slips + '/' + expectedId, { headers })).status(), 404)
    console.log('Email-only verified operator cannot read or download another person’s own payslip')
  } finally { await operator.close() }
} finally {
  await browser.close()
  await db.$disconnect()
}
