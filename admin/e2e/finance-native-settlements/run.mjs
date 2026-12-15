import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, relative, isAbsolute, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { hostname } from 'node:os'
import { chromium } from 'playwright-core'
import { ADMIN_URL, chromiumPath } from '../navigation/lib/config.mjs'
import { startAdmin } from '../connected-mail/servers.mjs'

// Local-only authored journey. Never add to CI or ordinary admin unit-test scripts.
const repo = resolve(import.meta.dirname, '../../..')
const base = process.env.FINANCE_NATIVE_SETTLEMENTS_FIXTURE_URL
  || ADMIN_URL + '/e2e/finance-native-settlements/index.html'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'Local fixture required')
assert.equal(process.env.VITE_FINANCE_NATIVE_SETTLEMENTS_FIXTURE, '1', 'Explicit synthetic fixture flag required')
const root = process.env.FINANCE_NATIVE_SETTLEMENTS_ARTIFACTS_DIR
const rel = root ? relative(repo, resolve(root)) : ''
assert.ok(root && isAbsolute(root) && (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)),
  'Use an absolute artifact directory outside the checkout')
const output = resolve(root, 'settlements-' + new Date().toISOString().replaceAll(':', '-'))
await mkdir(output, { recursive: true })
const copy = JSON.parse(await readFile(resolve(repo, 'admin/src/i18n/locales/en-GB/financeNativeSettlements.json'), 'utf8'))
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const evidence = [], failures = []
let browser, admin, completed = false
const shot = async (page, width, name) => {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name + ' overflow')
  await page.screenshot({ path: resolve(output, width + '-' + name + '.png'), fullPage: true })
  evidence.push({ width, name, url: page.url() })
}
const calls = page => page.evaluate(() => window.__financeNativeSettlementsFixture.state.calls)
const actionForm = page => page.locator('form').filter({ has: page.getByRole('button', { name: copy.review, exact: true }) }).last()
const confirm = async page => {
  await actionForm(page).getByRole('button', { name: copy.review, exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: copy.confirm, exact: true }).click()
}
const fill = async (page, amount) => {
  const form = actionForm(page)
  if (amount) await form.getByLabel(copy.fields.amount, { exact: true }).fill(amount)
  await form.getByLabel(copy.fields.date, { exact: true }).fill('2026-11-08')
}
try {
  admin = await startAdmin()
  browser = await chromium.launch({ executablePath: chromiumPath(), headless: true })
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport })
    const page = await context.newPage(), errors = []
    page.on('pageerror', error => errors.push(String(error)))
    try {
      await page.goto(base)
      await page.getByText('Synthetic third-party payer', { exact: true }).waitFor()
      assert.equal((await calls(page)).length, 0)
      await shot(page, viewport.width, 'inventory')
      await page.getByRole('button', { name: copy.actions.settlement.record, exact: true }).click()
      await page.getByRole('button', { name: copy.chooseDebtor, exact: true }).click()
      await page.getByRole('button', { name: 'Use synthetic debtor', exact: true }).click()
      const form = actionForm(page)
      await form.getByLabel(copy.fields.payerDescription).fill('Synthetic independent payer')
      await form.getByLabel(copy.fields.currency).fill('GBP')
      await fill(page, '25.00')
      await form.getByRole('button', { name: copy.chooseEvidence }).click()
      await page.getByRole('button', { name: 'Use synthetic receipt evidence', exact: true }).click()
      await form.getByRole('button', { name: copy.review, exact: true }).click()
      await shot(page, viewport.width, 'record-review')
      assert.equal((await calls(page)).length, 0)
      await page.getByRole('dialog').getByRole('button', { name: copy.confirm, exact: true }).click()
      await page.getByText(copy.committed, { exact: true }).waitFor()
      assert.equal((await calls(page)).filter(row => row.action === 'settlement.record').length, 1)
      await page.getByRole('button', { name: copy.open, exact: true }).first().click()
      await page.getByRole('heading', { name: copy.currentCapacity, exact: true }).waitFor()
      await shot(page, viewport.width, 'receipt')
    } finally { await context.close() }
    const detailContext = await browser.newContext({ viewport })
    const detail = await detailContext.newPage()
    detail.on('pageerror', error => errors.push(String(error)))
    try {
      await detail.goto(base + '?page=detail')
      await detail.getByRole('button', { name: copy.actions.allocation.create, exact: true }).click()
      const invoiceId = await detail.evaluate(() => window.__financeNativeSettlementsFixture.invoice.id)
      await detail.getByRole('combobox', { name: copy.invoice, exact: true }).selectOption(invoiceId)
      await detail.getByText(copy.due + ': 120.00 GBP', { exact: true }).waitFor()
      await fill(detail, '10.00'); await confirm(detail)
      await detail.getByText('140.00 GBP', { exact: true }).waitFor()
      await shot(detail, viewport.width, 'allocated')
      await detail.getByRole('button', { name: copy.actions.allocation.reverse, exact: true }).click()
      await fill(detail)
      await actionForm(detail).getByLabel(copy.fields.reason).fill('Synthetic wrong invoice')
      await confirm(detail)
      await detail.getByText(copy.reversedOn.replace('{{date}}', '2026-11-08'), { exact: true }).waitFor()
      await shot(detail, viewport.width, 'reversed')
      await detail.getByRole('button', { name: copy.actions.refund.record, exact: true }).click()
      await fill(detail, '5.00')
      await actionForm(detail).getByRole('button', { name: copy.chooseEvidence }).click()
      await detail.getByRole('button', { name: 'Use synthetic refund evidence', exact: true }).click()
      await confirm(detail)
      await detail.getByText('145.00 GBP', { exact: true }).waitFor()
      await shot(detail, viewport.width, 'recorded-refund')
      await detail.getByLabel(copy.knownByUtc).fill('2026-11-08T12:00')
      await detail.getByLabel(copy.effectiveByUtc).fill('2026-11-08T13:00')
      await detail.getByRole('button', { name: copy.readHistory }).click()
      await detail.getByRole('heading', { name: copy.historicalCapacity }).waitFor()
      await shot(detail, viewport.width, 'historical')
      const effects = (await calls(detail)).filter(row => row.action !== 'recover')
      assert.deepEqual(effects.map(row => row.action), ['allocation.create', 'allocation.reverse', 'refund.record'])
      assert.equal(effects[0].input.disputedAmount, null)
      assert.equal('money' in effects[1].input, false)
      assert.equal('invoiceId' in effects[2].input, false)
    } finally { await detailContext.close() }
    for (const mode of ['empty', 'readOnly', 'denied', 'foreign', 'source', 'lost', 'unknownBefore', 'conflict', 'credit', 'effectsUnavailable', 'attachment']) {
      const c = await browser.newContext({ viewport }), p = await c.newPage()
      p.on('pageerror', error => errors.push(String(error)))
      try {
        await p.goto(base + '?page=' + (mode === 'credit' ? 'credit' : mode === 'empty' ? 'inventory' : 'detail') + '&mode=' + mode)
        if (mode === 'attachment') {
          await p.getByRole('button', { name: copy.actions.refund.record, exact: true }).click()
          await fill(p, '5.00')
          await actionForm(p).getByRole('button', { name: copy.chooseEvidence }).click()
          await p.getByRole('button', { name: 'Use synthetic refund evidence', exact: true }).click()
          await actionForm(p).getByRole('button', { name: copy.review, exact: true }).click()
          await p.getByText(copy.states.retentionUnavailable, { exact: true }).waitFor()
          assert.equal((await calls(p)).length, 0)
        } else if (mode === 'empty') {
          await p.getByText(copy.empty, { exact: true }).waitFor()
          assert.equal((await calls(p)).length, 0)
        } else if (['lost', 'unknownBefore', 'conflict'].includes(mode)) {
          await p.getByRole('button', { name: copy.actions.allocation.create, exact: true }).click()
          const invoiceId = await p.evaluate(() => window.__financeNativeSettlementsFixture.invoice.id)
          await p.getByRole('combobox', { name: copy.invoice, exact: true }).selectOption(invoiceId)
          await fill(p, '10.00'); await confirm(p)
          await p.getByText(copy.states[mode === 'conflict' ? 'conflict' : 'unknown'], { exact: true }).waitFor()
          if (mode !== 'conflict') {
            await fill(p, '11.00')
            await p.getByRole('button', { name: copy.recover, exact: true }).click()
            if (mode === 'unknownBefore') {
              await p.getByText(copy.states.absent, { exact: true }).waitFor()
              await p.evaluate(() => { window.__financeNativeSettlementsFixture.state.mode = 'ready' })
              await p.getByRole('button', { name: copy.retryExact, exact: true }).click()
            }
            await p.getByText(copy.committed, { exact: true }).waitFor()
            const attempts = (await calls(p)).filter(row => row.action === 'allocation.create')
            assert.equal(attempts.length, mode === 'lost' ? 1 : 2)
            assert.equal(attempts[0].input.money.amount, '10.00')
            if (attempts[1]) assert.deepEqual(attempts[0].input, attempts[1].input)
            await p.getByRole('combobox', { name: copy.invoice, exact: true }).selectOption(invoiceId)
            await actionForm(p).getByLabel(copy.fields.amount).waitFor()
            assert.equal(await actionForm(p).getByLabel(copy.fields.amount).inputValue(), '11.00')
          }
        } else if (mode === 'source') {
          await p.getByRole('alert').first().waitFor()
          await p.getByText('Synthetic third-party payer', { exact: false }).waitFor()
          assert.equal(await p.getByRole('heading', { name: copy.currentCapacity, exact: true }).count(), 0)
        } else if (mode === 'denied' || mode === 'foreign') {
          await p.getByRole('alert').first().waitFor()
          assert.equal(await p.getByText('Synthetic third-party payer', { exact: true }).count(), 0)
        } else {
          await p.getByRole('heading', { name: copy.currentCapacity, exact: true }).waitFor()
          if (mode === 'readOnly' || mode === 'effectsUnavailable') assert.equal(await p.getByRole('button', {
            name: copy.actions.allocation.create, exact: true }).count(), 0)
          if (mode === 'credit') await p.getByText(copy.creditMeaning, { exact: true }).waitFor()
        }
        await shot(p, viewport.width, mode)
      } finally { await c.close() }
    }
    assert.deepEqual(errors, [])
  }
  assert.ok(evidence.length > 0, 'No browser cases ran')
  completed = true
} catch (error) { failures.push(error.stack ?? String(error)); throw error }
finally {
  await browser?.close(); await admin?.stop()
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ revision, hostname: hostname(),
    completed, failures, evidence }, null, 2) + '\n')
}
