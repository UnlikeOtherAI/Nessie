import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

assert.ok(!process.env.CI && process.env.NODE_ENV !== 'production', 'Finance journey is local-only')
const port = Number(process.env.NESSIE_ADMIN_PORT)
assert.ok(Number.isInteger(port) && port > 1023 && port < 65536)
const origin = 'http://127.0.0.1:' + port
const path = '/api/v1/finance/access/payroll'
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const context = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 850 } })
const page = await context.newPage()
page.setDefaultTimeout(270_000)
let headers
const same = (a, b) => JSON.stringify([...a.roles].sort()) === JSON.stringify([...b.roles].sort())
  && JSON.stringify(a.departmentIds) === JSON.stringify(b.departmentIds)
async function read() {
  const result = await page.request.get(origin + path, { headers: { ...headers, 'x-nessie-payroll-self-assignment': '1' } })
  assert.equal(result.status(), 200)
  return (await result.json()).data
}
async function exercise(name, self) {
  const roles = self ? ['Payroll manager', 'Payroll approver', 'Payroll setup'] : ['Payroll manager', 'Payroll setup']
  const desired = { roles: self ? ['manager', 'approver', 'setup'] : ['manager', 'setup'], departmentIds: null }
  let original, memberId, scope
  try {
    const workspace = await read()
    const member = workspace.members.find(person => self ? person.selfAssignable : person.displayName === name)
    assert.ok(member)
    assert.equal(member.displayName, self ? 'Finance test operator' : 'Finance test employee')
    assert.deepEqual(member.assignment, { roles: [], departmentIds: null }, 'Preserve existing assignments')
    original = member.assignment
    memberId = member.userId
    scope = { teamId: workspace.teamId, organizationId: workspace.organizationId }
    await page.goto(origin + '/admin/finance?section=access', { waitUntil: 'commit' })
    const picker = page.locator('main select:visible').filter({ has: page.locator('option', { hasText: name }) }).last()
    const section = picker.locator('xpath=ancestor::fieldset[1]')
    const selectPerson = () => picker.selectOption({ label: name })
    await selectPerson()
    if (self) {
      assert.equal(await section.getByRole('checkbox', { name: 'Accountant (read only)', exact: true }).isDisabled(), true)
    }
    for (const role of roles) await section.getByRole('checkbox', { name: role, exact: true }).check()
    const saved = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'PUT')
    await section.getByRole('button', { name: /^save role$/i }).click()
    assert.equal((await saved).status(), 200)
    const changed = (await read()).members.find(person => person.userId === memberId).assignment
    assert.ok(same(changed, desired))
    await page.reload({ waitUntil: 'commit' })
    await selectPerson()
    for (const role of roles) {
      const control = section.getByRole('checkbox', { name: role, exact: true })
      assert.equal(await control.isChecked(), true)
      await control.uncheck()
    }
    const removed = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'PUT')
    await section.getByRole('button', { name: /^save role$/i }).click()
    assert.equal((await removed).status(), 200)
    assert.ok(same((await read()).members.find(person => person.userId === memberId).assignment, original))
    console.log(name + ' payroll roles persisted through reload and were removed through Finance Access.')
  } finally {
    if (original && memberId && scope) {
      const latest = (await read()).members.find(person => person.userId === memberId).assignment
      if (!same(latest, original)) {
        assert.ok(same(latest, desired), 'Preserve concurrent changes')
        const restored = await page.request.put(origin + path, { headers,
          data: { ...scope, userId: memberId, previous: latest, assignment: original } })
        assert.equal(restored.status(), 200)
      }
    }
  }
}
try {
  await page.goto(origin + '/api/finance-journey/start', { waitUntil: 'commit' })
  await page.waitForURL(origin + '/finance', { waitUntil: 'commit', timeout: 120_000 })
  const token = await page.evaluate(() => localStorage.getItem('nessie.admin.token'))
  assert.ok(token, 'The fixture must issue a real signed session')
  headers = { authorization: 'Bearer ' + token, origin }
  await exercise('Yourself', true)
  await exercise('Finance test employee', false)
} catch (error) {
  const description = await page.locator('body').innerText({ timeout: 5000 }).catch(() => '')
  console.error('Access screen at ' + new URL(page.url()).pathname + ': ' + description.slice(-1500))
  throw error
} finally { await browser.close() }
