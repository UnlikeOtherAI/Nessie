import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { captureBillingState } from '../billing-organisation/shell.mjs'

const copyUrl = new URL('../../src/i18n/locales/en-GB/billing.json', import.meta.url)
const copy = JSON.parse(await readFile(copyUrl, 'utf8'))

export const verifyDocumentRecovery = async (page, { kind, proofDir, label, ready }) => {
  const words = copy[kind]
  const capability = (url) => url.pathname === '/api/v1/billing-platform/billing/capability'
  const financialList = (url) => url.pathname === `/api/v1/billing-platform/billing/${kind}`
  let fail = true
  const unavailable = (route) => route.fulfill({ status: 503, json: {
    error: { code: 'UOA_BILLING_UPSTREAM_REJECTED', message: 'Billing is temporarily unavailable.' },
  } })
  await page.route(capability, (route) => fail ? unavailable(route) : route.fallback())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('alert').filter({ hasText: words.unavailable }).waitFor()
  assert.equal(await page.getByText(words.managerOnly, { exact: true }).count(), 0)
  assert.equal(await page.getByText(words.empty, { exact: true }).count(), 0)
  await captureBillingState(page, resolve(proofDir, `${label}-capability-unavailable.png`))
  fail = false
  await page.getByRole('button', { name: copy.cycles.retry, exact: true }).click()
  await ready()
  await page.unroute(capability)

  fail = true
  await page.route(financialList, (route) => fail ? unavailable(route) : route.fallback())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('alert').filter({ hasText: words.unavailable }).waitFor()
  assert.equal(await page.getByText(words.empty, { exact: true }).count(), 0)
  assert.equal(await page.getByText(words.managerOnly, { exact: true }).count(), 0)
  await captureBillingState(page, resolve(proofDir, `${label}-list-unavailable.png`))
  fail = false
  await page.getByRole('button', { name: copy.cycles.retry, exact: true }).click()
  await ready()
  await page.unroute(financialList)
}
