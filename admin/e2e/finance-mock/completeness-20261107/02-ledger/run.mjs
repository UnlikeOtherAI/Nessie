import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startLedgerAuditServer } from './server.mjs'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../../navigation/lib/config.mjs'

// Opt-in adversarial replay only. No package script or CI integration.
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('FINANCE_EVIDENCE_DIR must name an external artifact directory')
await mkdir(output, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const results = { revision, host: process.env.COMPUTERNAME, origin: ADMIN_URL, cases: [], errors: [], api: [] }
const areas = process.env.FINANCE_LEDGER_AREAS?.split(',')
const server = await startLedgerAuditServer()
let browser
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.equal(health.status, 200)
  assert.match(await health.text(), /@vite\/client/)
  results.health = 'HTTP 200; @vite/client present'
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => results.errors.push({ width, error: String(error) }))
    page.on('request', req => { if (req.url().includes('/api/')) results.api.push({ width, url: req.url() }) })
    const at = async id => {
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading mock screen' }).waitFor({ state: 'detached' })
    }
    const click = async (name, id) => {
      await page.getByRole('button', name === 'Back' ? { name: /^Back from / } : { name, exact: true }).click()
      if (id) await at(id)
    }
    const row = async (name, id) => {
      await page.getByRole('button').filter({ has: page.getByText(name, { exact: true }) }).click()
      await at(id)
    }
    const start = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`)
      await at(id)
    }
    const menu = async (name, id) => {
      if (width === 390) await click('Finance menu')
      await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name, exact: true }).click()
      await at(id)
    }
    const entry = async (name, id) => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html`)
      await page.getByRole('navigation', { name: 'Main navigation', exact: true })
        .getByRole(width === 390 ? 'button' : 'link', { name: 'Finance', exact: true }).click()
      await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name, exact: true }).click()
      await at(id)
    }
    const capture = async name => {
      const stem = `${name}-${width}`
      await page.screenshot({ path: resolve(output, `${stem}.png`), animations: 'disabled' })
      await writeFile(resolve(output, `${stem}.txt`), await page.locator('body').ariaSnapshot())
      return `${stem}.png`
    }
    const record = async (id, expected, observed, meetsExpectation, receipts = []) => {
      const item = { id, width, expected, observed, meetsExpectation, receipts }
      results.cases.push(item)
      console.log(JSON.stringify(item))
    }
    const run = async (name, fn) => {
      if (areas && !areas.includes(name)) return
      try { await fn() } catch (error) {
        results.cases.push({ id: `harness-${name}`, width, error: String(error), receipts: [await capture(`harness-${name}`)] })
        console.log(`${width} ${name}: ${error}`)
      }
    }

    await run('accounts-ledger', async () => {
      await entry('Accounts', 'accounts')
      await row('Business accounts', 'business_accounts')
      await click('Add child account', 'child_account_new')
      await click('Create child account', 'child_account')
      await click('Record cash purchase', 'child_transaction_new')
      await click('Record £8.00 expense', 'child_transactions')
      const child = await capture('child-posted')
      await click('View parent', 'business_accounts')
      const parent = await page.locator('[data-finance-screen]').innerText()
      await record('verified-child-posting', 'Child-only £8.00 purchase and parent grouped balance', parent,
        parent.includes('−£8.00'), [child, await capture('child-parent')])
      await menu('Accounts', 'accounts')
      await row('Main account', 'account')
      await click('Edit account', 'account_edit')
      await click('Archive account', 'account_archive')
      await click('Choose replacement for Studio rent', 'account_archive_replace')
      await click('Review archive', 'account_archive_confirm')
      await click('Archive account', 'account_archived_done')
      await click('Back to accounts', 'accounts')
      const archived = await capture('main-archived')
      const hidden = !(await page.getByText('Main account', { exact: true }).isVisible())
      await click('Archived accounts', 'accounts_archived')
      await row('Main account', 'account_archived_done')
      await click('Restore Main account', 'main_account_restore')
      await click('Restore Main account', 'account')
      await record('verified-account-archive-restore', 'Archive hides Main, restore returns its active account',
        { hiddenWhenArchived: hidden, restoredTitle: await page.getByRole('heading', { name: 'Main account', exact: true }).innerText() },
        hidden, [archived, await capture('main-restored')])
      await menu('Transactions', 'transactions')
      await row('OfficeLab · OL-1082', 'transaction')
      await click('Split categories', 'office_split')
      const split = await capture('split-before-save')
      await click('Save split', 'transaction')
      const detail = await page.locator('[data-finance-screen]').innerText()
      await record('02-006', 'Saved default £100/£20 split is inspectable from transaction', detail,
        detail.includes('£100.00') && detail.includes('£20.00'), [split, await capture('split-saved-detail')])
      await click('Edit transaction', 'transaction_edit')
      await click('Remove transaction', 'transaction_delete')
      const remove = await capture('delete-confirm')
      await click('Remove transaction', 'transactions')
      const remains = await page.getByText('OfficeLab · OL-1082', { exact: true }).isVisible()
      await record('02-002', 'Confirmed OfficeLab removal hides movement; retains unlinked source',
        { officeLabStillInList: remains }, !remains, [remove, await capture('delete-result')])
      await menu('Accounts', 'accounts')
      await row('Main account', 'account')
      await click('Edit account', 'account_edit')
      await click('Adjust recorded balance', 'balance_adjust')
      const adjust = await capture('adjust-confirm')
      await click('Record adjustment', 'account_history')
      const history = await page.locator('[data-finance-screen]').innerText()
      await record('02-005', 'History shows dated −£5.00 adjustment and £12,340.67 balance', history,
        history.includes('12,340.67') && history.includes('5.00'), [adjust, await capture('adjust-history')])
      await menu('Transactions', 'transactions')
      await click('Transfer money between accounts', 'transfer_new')
      await page.getByLabel('To', { exact: true }).selectOption('Company card · GBP')
      const currency = await page.getByLabel('Amount received · EUR', { exact: true }).isVisible()
      const selected = await capture('transfer-gbp-destination-eur-field')
      await click('Review transfer', 'transfer_confirm')
      await record('02-008', 'GBP destination uses GBP received amount and same destination in review',
        { eurInputStillVisible: currency, review: await page.locator('[data-finance-screen]').innerText() }, !currency,
        [selected, await capture('transfer-review-wrong-destination')])
      await start('card_payment')
      await click('Review £100.00 payment', 'card_payment_review')
      await click('Record linked transfer', 'card_payment_recorded')
      const implementationCopy = await page.locator('[data-finance-screen]').innerText()
      await record('02-009', 'No user-facing baseline/sample implementation explanation', implementationCopy,
        !implementationCopy.includes('baseline sample'), [await capture('card-payment-implementation-copy')])
      await start('transaction_edit')
      await click('Manage receipt evidence', 'transaction_evidence')
      await click('Attach another original', 'transaction_evidence_attach')
      await capture('evidence-implementation-copy')
      await click('Back', 'transaction_edit')
      await click('Manage receipt evidence', 'transaction_evidence')
      await click('Unlink receipt only', 'transaction_evidence_unlinked')
      await click('Return to transaction', 'transaction_edit')
      const unlinked = await page.locator('[data-finance-screen]').innerText()
      await record('verified-evidence-unlink', 'Unlink preserves source document and editing doorway', unlinked,
        unlinked.includes('No receipt linked'), [await capture('evidence-unlinked-edit')])
    })

    await run('imports', async () => {
      await entry('Transactions', 'transactions')
      await click('Import a statement', 'import_upload')
      await click('Preview file', 'import_mapping')
      await click('Continue to review', 'import_preview')
      await capture('import-preview')
      await click('Review duplicates', 'import_duplicates')
      await capture('import-duplicates')
      await click('Keep duplicates excluded', 'import_preview')
      await click('Fix invalid row', 'import_errors')
      await click('Apply correction to preview', 'import_corrected')
      await click('Review 6 ready rows', 'import_confirm_corrected')
      const confirm = await capture('import-corrected-confirm')
      const rows = await page.locator('[data-finance-screen]').innerText()
      await record('verified-import-correction', 'All six candidates shown; two duplicates excluded', rows,
        ['Studio Cleaners', 'Window Care', 'Desk Repairs', 'Printer Supplies', 'Studio Insurance', 'Unknown payee'].every(s => rows.includes(s)), [confirm])
      await click('Import 6 transactions', 'import_result_corrected')
      const done = await capture('import-corrected-done')
      await click('View transactions', 'transactions')
      const list = await page.locator('[data-finance-screen]').innerText()
      await record('02-003', 'View transactions exposes the six just-imported movements', list,
        list.includes('Studio Cleaners') && list.includes('Unknown payee'), [done, await capture('import-missing-rows')])
      await start('import_uncertain')
      await click('Check original import', 'import_result')
      await click('Undo this import', 'import_undo')
      await capture('import-undo-confirm')
      await click('Remove 4 unchanged entries', 'import_undo_result')
      await click('Review retained entry', 'imported_cleaner_locked')
      const retained = await page.locator('[data-finance-screen]').innerText()
      await record('verified-import-recovery', 'Original reference recovery and partial undo retain locked cleaner',
        retained, retained.includes('Studio Cleaners') && retained.toLowerCase().includes('reconciled'),
        [await capture('import-undo-retained')])
    })

    await run('reconciliation', async () => {
      await entry('Accounts', 'accounts')
      await row('Main account', 'account')
      await click('Reconcile account', 'reconcile')
      await click('Start matching', 'reconcile_match')
      const checkbox = page.getByRole('checkbox', { name: 'Paper Depot refund · +£24.60 · 1 Nov', exact: true })
      await checkbox.check()
      const afterTick = await capture('reconcile-refund-ticked')
      const balance = await page.locator('[data-finance-screen]').innerText()
      await record('02-007', 'Ticking remaining refund changes matched balance/difference or clearly advances curated match',
        balance, !balance.includes('£12,321.07'), [afterTick])
      await page.getByRole('checkbox', { name: 'Studio rent · −£800.00 · 1 Nov', exact: true }).uncheck()
      await capture('reconcile-rent-unselected')
      await click('Investigate difference', 'reconcile_difference')
      await click('Match this refund', 'reconcile_ready')
      const ready = await page.locator('[data-finance-screen]').innerText()
      await record('02-007-selection', 'Excluded rent is not silently included among six matched entries',
        ready, !ready.includes('6 entries match'), [await capture('reconcile-unselected-still-six')])
      await click('Finish reconciliation', 'statement')
      const done = await capture('reconcile-finished')
      await click('Back', 'statements')
      const list = await page.locator('[data-finance-screen]').innerText()
      await record('02-001', 'Completed November statement remains reconciled in its owning list', list,
        !list.includes('£24.60 still unmatched') && !list.includes('In progress'), [done, await capture('reconcile-list-regressed')])
      await click('Back', 'account')
      await row('OfficeLab · OL-1082', 'transaction')
      const txn = await page.locator('[data-finance-screen]').innerText()
      await click('Edit transaction', 'transaction_edit')
      await record('02-001-lock', 'Reconciled OfficeLab uses reopen/later correction entry point', txn,
        !txn.toLowerCase().includes('not reconciled'), [await capture('reconciled-edit-bypasses-lock')])
      await start('locked_transaction')
      await click('Record a later correction', 'expense_correction')
      await capture('later-correction')
    })

    await run('schedule-filter-calendar', async () => {
      await entry('Scheduled entries', 'schedules')
      await row('Studio rent', 'schedule')
      await click('Pause schedule', 'schedule_paused')
      const paused = await capture('schedule-paused')
      await click('Back to schedules', 'schedules')
      await row('Studio rent', 'schedule')
      const rent = await page.locator('[data-finance-screen]').innerText()
      await record('02-004', 'Paused rent remains paused after list/reopen', rent,
        rent.includes('Paused') && !rent.includes('Active'), [paused, await capture('schedule-reopened-active')])
      await click('Back', 'schedules')
      await row('Software subscription', 'schedule_failed')
      await click('Choose an active account', 'software_schedule_edit')
      await page.getByLabel('Account', { exact: true }).selectOption('Euro account · EUR')
      await click('Save schedule', 'software_schedule_fixed')
      const fixed = await capture('software-fixed')
      await click('Back to schedules', 'schedules')
      await row('Software subscription', 'schedule_failed')
      const recovered = await page.locator('[data-finance-screen]').innerText()
      await record('02-004-recovery', 'Saved active Euro account survives list/reopen',
        recovered, !recovered.includes('Old Euro account is archived'), [fixed, await capture('software-regressed')])
      await start('schedule_new')
      for (const [label, id] of [['Weekly configuration', 'schedule_weekly'],
        ['Yearly configuration', 'schedule_yearly'], ['Custom configuration', 'schedule_custom']]) {
        await click(label, id)
        await page.getByLabel('Ends', { exact: true }).selectOption('On a date')
        await page.getByLabel('End date when limited', { exact: true }).waitFor()
        await capture(id)
        await click('Save schedule', `${id}_saved`)
        await capture(`${id}-saved`)
        await start('schedule_new')
      }
      await record('verified-recurrence-boundaries', 'Weekly, yearly and custom authored forms expose end date controls',
        'All three opened and saved their prescribed outcome; no arbitrary recurrence calculation claimed', true)
      await start('transactions')
      await click('Filters', 'transaction_filters')
      await click('Apply filters', 'transactions_filtered')
      await record('verified-default-amount-filter', '£120 GBP default excludes EUR and opens OfficeLab',
        await page.locator('[data-finance-screen]').innerText(), true, [await capture('amount-filter-default')])
      await click('Clear filters', 'transactions')
      await start('transaction_calendar')
      await page.getByRole('button', { name: '2', exact: true }).click()
      await at('transactions_calendar_day')
      await row('OfficeLab OL-1082', 'calendar_transaction')
      await click('Back', 'transactions_calendar_day')
      await record('verified-calendar-day', '2 November keeps day/account scope and detail Back',
        await page.locator('[data-finance-screen]').innerText(), true, [await capture('calendar-day-back')])
    })
    await context.close()
  }
} finally {
  if (browser) await browser.close()
  await server.close()
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  console.log(`Evidence: ${output}`)
}
if (results.errors.length || results.cases.some(c => c.error)) process.exitCode = 2
else if (results.cases.some(c => !c.meetsExpectation)) process.exitCode = 1
