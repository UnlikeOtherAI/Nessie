import assert from 'node:assert/strict'
import { createClientsFinanceFixture } from '../clients-finance/fixtures.mjs'

export const ids = {
  account: '0bfc0940-b27c-4add-9e2e-1d817418c23a', statement: '3878515f-8a1b-4cc2-aa0e-6873e474e379',
  line: '70027460-3f35-4dcc-9d60-36d4a29ca3c4', entry: '8fa82069-30b1-4401-96c8-57671fc9d0d2',
}
export const csv = 'date,reference,description,amount\r\n2026-11-01,TEST-42,"Team printing, November",-22.40\r\n'
export const originalName = 'demo-statement.csv'
const base = '/api/v1/finance/cash'
const date = '2026-11-03'
const importedOn = '2026-11-04T14:30:00.000Z'

// Browser journey owns the UI and transport shape. The PostgreSQL test owns accounting and transaction correctness.
export function bankFixture() {
  const fixture = createClientsFinanceFixture()
  let imported = false
  let matchedEntries = []
  let closed = false
  let readOnly = false
  let revision = 1
  let failWrite = true
  const history = []
  const seen = []
  const account = { id: ids.account, title: 'Team current account', currency: 'GBP', amount: '77.60',
    opening: '100.00', archived: false }
  const statement = { id: ids.statement, endDate: date, closingAmount: '77.60', recordedBalance: '77.60',
    difference: '0.00', revision, importedOn, filename: originalName, closed, unmatched: 1, unmatchedEntries: 1,
    canClose: false, canReopen: false,
  }
  const supplier = 'Northstar Print Services'
  const otherSupplier = 'Southbank Print Services'
  const sameBook = { organizationId: fixture.binding.organizationId, teamId: fixture.binding.teamId }
  const match = { id: ids.entry, description: 'Recorded printing', date: '2026-11-01', amount: '-22.40' }
  const transfer = { id: '32f7e218-e9bb-469e-a49b-80dd19bb128a',
    description: 'Reserve transfer', date: match.date, amount: '-20.00' }
  const fee = { id: '8028c491-ff2f-457a-8c17-84f4ff58497c',
    description: 'Transfer fee', date: match.date, amount: '-2.40' }
  return { ...fixture, seen, readOnly: () => { readOnly = true }, async respond(route, request) {
    const url = new URL(request.url())
    const req = request.method()
    const matched = matchedEntries.length > 0
    const json = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
    if (req === 'GET' && url.pathname === '/api/v1/integrations/mandatory-actions') return json([])
    if (!url.pathname.startsWith(base)) return fixture.respond(route, request)
    seen.push([req, url.pathname, Object.fromEntries(url.searchParams)])
    if (req === 'GET' && (url.pathname === base + '/effect-proposals' || url.pathname === base + '/statement-import-proposals'
      || url.pathname === base + '/bank-lines/' + ids.line + '/proposals'
      || url.pathname === base + '/statements/' + ids.statement + '/proposals')) return json([])
    if (req === 'GET' && url.pathname === base + '/reports/overview')
      return json({ ...sameBook, through: date, balances: [{ currency: account.currency, amount: account.amount }] })
    if (req === 'POST' && url.pathname === base + '/statements/review') {
      const input = request.postDataJSON()
      assert.equal(input.accountId, ids.account)
      assert.equal(input.endDate, date)
      assert.equal(input.closingAmount, '77.60')
      assert.equal(input.filename, originalName)
      const decoded = Buffer.from(input.original, 'base64').toString()
      const invalid = decoded.includes('INVALID')
      return json({ ...sameBook, accountId: ids.account, currency: 'GBP', existingId: imported ? ids.statement : null,
        issues: invalid ? [{ code: 'rowAmount', row: 2 }] : [],
        rows: invalid ? [] : [{ externalId: 'TEST-42', date: '2026-11-01', description: 'Team printing, November',
          amount: '-22.40', row: 2, duplicate: imported }],
      })
    }
    if (req === 'POST' && url.pathname === base) {
      const { key, command } = request.postDataJSON()
      assert.equal(readOnly, false)
      let resultId = ids.statement
      switch (command.action) {
        case 'statementImport': {
          assert.equal(Buffer.from(command.source.original, 'base64').toString(), csv)
          if (failWrite) {
            failWrite = false
            return route.fulfill({ status: 503, body: JSON.stringify({ error: { code: 'TEST_FAILURE', message: 'Retry test' } }),
              contentType: 'application/json' })
          }
          imported = true
          break
        }
        case 'matchGroup': {
          assert.equal(command.lineId, ids.line)
          assert.deepEqual(command.expectedEntryIds, matchedEntries.map(entry => entry.id))
          assert.ok(!closed)
          const next = command.entryIds
          if (next.length === 2) assert.deepEqual(next, [transfer.id, fee.id])
          else if (next.length) assert.deepEqual(next, [match.id])
          matchedEntries = next.map(id => [match, transfer, fee].find(entry => entry.id === id))
          resultId = ids.line
          break
        }
        case 'statementClose': {
          assert.equal(command.statementId, ids.statement)
          assert.equal(command.expectedRevision, revision++)
          assert.equal(matched, true)
          closed = true
          history.unshift({ sequence: revision, action: 'closed', at: importedOn, reason: null,
            endDate: date, closingAmount: '77.60', recordedBalance: '77.60', previousEndDate: null, previousClosingAmount: null })
          break
        }
        case 'statementReopen': {
          assert.equal(command.statementId, ids.statement)
          assert.equal(command.expectedRevision, revision++)
          assert.equal(command.reason, 'Review this match')
          assert.equal(closed, true)
          closed = false
          history.unshift({ sequence: revision, action: 'reopened', at: importedOn, reason: command.reason,
            endDate: date, closingAmount: '77.60', recordedBalance: '77.60', previousEndDate: null, previousClosingAmount: null })
          break
        }
        default: throw new Error('Unexpected bank command ' + command.action)
      }
      return json({ key, resultId })
    }
    if (req === 'GET' && url.pathname === base + '/statements/' + ids.statement + '/original') {
      return route.fulfill({ status: 200, contentType: 'text/csv', body: csv })
    }
    assert.equal(req, 'GET')
    assert.equal(url.pathname, base)
    const filter = Object.fromEntries(url.searchParams)
    const amount = { accountId: ids.account, account: account.title, currency: 'GBP', amount: '-22.40' }
    const line = { ...amount, id: ids.line, title: 'Team printing, November', date: '2026-11-01',
      reference: 'TEST-42', locked: closed, matched,
      source: { statementId: ids.statement, endDate: date, filename: originalName, row: 2 },
      ...(matched && { matchedEntries }),
    }
    let rows = []
    if (filter.area === 'accounts') rows = [account]
    else if (filter.area === 'reconciliation' && imported) {
      if (filter.candidateFor === ids.line && !matched) {
        const grouped = [transfer, fee].map(({ description, ...entry }) =>
          ({ ...amount, ...entry, title: description }))
        rows = filter.candidateGroup ? grouped : [
          { ...amount, date: match.date, id: '60951f65-73f1-448a-9340-23f4ef81b0fd',
            title: match.description, reference: otherSupplier },
          { ...amount, date: match.date, id: match.id, title: match.description, reference: supplier },
        ].filter(row => !filter.search || row.reference.toLowerCase().includes(filter.search.toLowerCase()))
      }
      else if (filter.statementView === 'statements') rows = [{ ...amount, id: ids.statement, title: originalName, date,
        amount: '77.60', statement: { ...statement, revision, closed, unmatched: matched ? 0 : 1, unmatchedEntries: matched ? 0 : 1,
          canClose: !closed && matched, canReopen: closed, history },
      }]
      else if (filter.lineId === ids.line || (filter.statementView === 'matched' ? matched : !matched)) rows = [line]
    }
    return json({ ...sameBook, area: filter.area, read: true, write: !readOnly, reconcile: !readOnly,
      ...(filter.accountId === ids.account && { selectedAccount: account }),
      preferredCurrency: null, total: rows.length, rows, page: Number(filter.page),
    })
  } }
}
