import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'

assert.ok(!process.env.CI && process.env.NODE_ENV !== 'production')
const port = Number(process.env.NESSIE_ADMIN_PORT)
assert.ok(Number.isInteger(port) && port > 1023 && port < 65536)
const origin = 'http://127.0.0.1:' + port
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const page = await browser.newPage({ locale: 'en-GB', viewport: { width: 1280, height: 850 } })
page.setDefaultTimeout(90_000)
const number = 'IMPORT-' + randomUUID().slice(0, 8)
const name = 'Payroll import fixture'
try {
  await page.goto(origin + '/api/finance-journey/start')
  await page.waitForURL('**/finance')
  const headers = { Authorization: 'Bearer ' + await page.evaluate(() => localStorage.getItem('nessie.admin.token')) }
  async function read(path) {
    const response = await page.request.get(origin + path, { headers })
    assert.equal(response.status(), 200, path)
    return (await response.json()).data
  }
  const members = await read('/api/v1/identity/team/members?status=ACTIVE&limit=100')
  const member = members.items.find(item => item.displayName === 'Finance test operator')
  assert.ok(member)
  const payroll = '/api/v1/finance/payroll'
  const home = await read(payroll)
  const employer = home.employers.find(choice => !home.employees.some(person =>
    person.employerId === choice.id && person.uoaSubject === member.uoaSub))
  assert.ok(employer)
  await page.goto(origin + '/finance/live/payroll/people')
  await page.getByRole('button', { name: 'Import people', exact: true }).click()
  if (home.employers.length > 1) await page.getByLabel('Employer', { exact: true }).selectOption(employer.id)
  await page.getByLabel('Paste cells').fill('Pay number\tName on payslips\n' + number + '\t' + name)
  await page.getByRole('button', { name: 'Match columns', exact: true }).click()
  await page.getByRole('button', { name: 'Check', exact: true }).click()
  await page.getByText('Review row', { exact: true }).click()
  await page.getByLabel('Match to').selectOption('create')
  await page.getByPlaceholder('Find a team member').fill(member.displayName)
  await page.getByRole('button', { name: member.displayName }).click()
  await page.getByRole('button', { name: 'Check changes' }).click()
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await page.getByText('Imported 1 rows from clipboard.tsv.').waitFor()
  const receipt = new URL(page.url()).searchParams.get('import')
  assert.ok(receipt)
  const person = (await read(payroll)).employees.find(employee => employee.employeeNumber === number)
  assert.ok(person)
  assert.equal(person.uoaSubject, member.uoaSub)
  assert.equal(person.payslipName, name)
  await page.goto(origin + '/finance/live/payroll/people/import')
  await page.getByRole('button', { name: 'Past imports' }).click()
  await page.getByText('clipboard.tsv', { exact: true }).first().click()
  assert.equal(new URL(page.url()).searchParams.get('import'), receipt)
  await page.getByRole('button', { name: 'Undo this import' }).click()
  await page.getByText('Import undone', { exact: true }).waitFor()
  assert.ok(!(await read(payroll)).employees.some(employee => employee.id === person.id))
  console.log('PASS signed People import, UOA member selection, receipt, history and undo')
} finally {
  await browser.close()
}
