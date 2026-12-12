import assert from 'node:assert/strict'
import { openChatDoorway } from './header-doorway.mjs'

const recordId = 'fixture-private-preparation-id'
const documentNumber = 'FINANCE-FIXTURE-123'
export const financePrivacyPath = '/finance/live/invoices/preparations/' + recordId

export const verifyFinancePrivacy = async ({ page, frameForPage, origin, queue, requests }) => {
  const response = await page.goto(origin + financePrivacyPath)
  assert.equal(response.status(), 200)
  const heading = page.getByRole('heading', { name: 'Prepared invoice ' + documentNumber })
  await heading.waitFor()
  await page.getByText('Fixture balance 123.45 GBP', { exact: true }).waitFor()
  assert.ok((await page.title()).includes(documentNumber))

  await openChatDoorway(page, { hasHelp: true, mode: 'Help' })
  await page.getByText('Review the prepared document before issuing it.', { exact: true }).waitFor()
  await page.getByRole('tab', { name: 'Assistant', exact: true }).click()
  const frame = await frameForPage(page)
  const previous = requests.length
  queue.push({ reply: 'Use Help to review the preparation steps.' })
  await frame.getByRole('textbox', { name: 'Message', exact: true }).fill('How do I review a prepared invoice?')
  await frame.getByRole('button', { name: 'Send', exact: true }).click()
  await frame.getByText('Use Help to review the preparation steps.', { exact: true }).waitFor()
  assert.equal(requests.length, previous + 1)

  const { page: observed } = requests.at(-1)
  assert.equal(observed.routeTemplate, '/finance/live/invoices/preparations/:preparationId')
  assert.equal(observed.title, 'Finance')
  const evidence = observed.text.split('\n\nPage:\n')
  const inventory = JSON.parse(evidence[0].slice('Controls:\n'.length))
  assert.deepEqual(inventory.controls.map(control => control.name), ['Finance home'])
  assert.equal(evidence[1]?.trim(), 'Finance home')
  for (const secret of [recordId, documentNumber, 'Fixture balance 123.45 GBP', 'Finalize fixture invoice']) {
    assert.equal(JSON.stringify(observed).includes(secret), false, secret)
  }
  await heading.waitFor({ state: 'attached' })
}
