import assert from 'node:assert/strict'
import test from 'node:test'
import { Link } from 'react-router-dom'
import { z } from 'zod'
import { EmployeeFinancePage } from '../src/components/features/finance/employee/EmployeeFinancePage'
import { FinanceBusinessLine } from '../src/components/features/finance/entities/FinanceBusinessLine'
import { useActiveFinanceEntity } from '../src/facades/finance-entities/active-entity'
import { useFinanceGetRead } from '../src/facades/finance-shared/read'
import { branch, head, mountFinanceBooks } from './support/finance-books-dom'

const record = '8d4130bc-d699-4cd2-942d-8d65791f3e7d'

function Accounts() {
  const query = useFinanceGetRead(['accounts'], '/api/v1/finance/cash?area=accounts',
    z.object({ shown: z.string().nullable() }))
  const { selectEntity } = useActiveFinanceEntity()
  return <>
    <FinanceBusinessLine />
    <output>{query.data?.shown ?? 'none'}</output>
    <button type="button" onClick={() => selectEntity(branch)}>Branch</button>
    <Link to="/finance/live/cash/transactions">Next</Link>
  </>
}

/** The accounts read, which answers with the business it was asked for. */
const cashBooks = () => {
  const asked: Array<string | null> = []
  return {
    asked,
    get: (path: string) => {
      if (!path.startsWith('/api/v1/finance/cash')) return undefined
      const business = new URLSearchParams(path.split('?')[1]).get('entityId')
      asked.push(business)
      return { shown: business }
    },
  }
}

const shown = (document: Document) => document.querySelector('output')?.textContent

test('the accounts page waits for the business, follows the switcher and keeps it on the next page', async () => {
  const books = cashBooks()
  const view = await mountFinanceBooks({ url: '/finance/live/cash/accounts', page: <Accounts />,
    get: books.get, holdEntities: true })
  try {
    assert.deepEqual(books.asked, [], 'nothing is read before the business is known')
    await view.answerEntities()
    assert.equal(shown(view.document), head)
    assert.equal(view.line(), 'head')
    await view.press(view.document.querySelector('button')!)
    assert.equal(shown(view.document), branch)
    assert.equal(view.line(), 'branch')
    await view.press(view.document.querySelector('a')!)
    assert.equal(shown(view.document), branch, 'a link that names no business keeps the chosen one')
    assert.deepEqual(books.asked, [head, branch])
  } finally {
    await view.close()
  }
})

test('a link that names a business keeps it on the next page', async () => {
  const books = cashBooks()
  const view = await mountFinanceBooks({ url: '/finance/live/cash/accounts?entityId=' + branch,
    page: <Accounts />, get: books.get })
  try {
    assert.equal(view.line(), 'branch')
    await view.press(view.document.querySelector('a')!)
    assert.equal(shown(view.document), branch)
    assert.ok(books.asked.every(business => business === branch), books.asked.join())
  } finally {
    await view.close()
  }
})

test('a remembered business that was archived gives way to the default one', async () => {
  const books = cashBooks()
  const view = await mountFinanceBooks({ url: '/finance/live/cash/accounts', page: <Accounts />,
    get: books.get, remembered: '10000000-0000-4000-8000-0000000000c3' })
  try {
    assert.equal(view.line(), 'head')
    assert.deepEqual(books.asked, [head])
  } finally {
    await view.close()
  }
})

test('a team with one business shows no business line and leaves record addresses alone', async () => {
  const books = cashBooks()
  const view = await mountFinanceBooks({ url: '/finance/live/cash/accounts/' + record, page: <Accounts />,
    get: books.get, businesses: 'one' })
  try {
    assert.equal(view.document.querySelector('[data-finance-business]'), null)
    assert.equal(view.addressBusiness(), null)
    assert.deepEqual(books.asked, [head], 'its requests still name it')
  } finally {
    await view.close()
  }
})

test('the address of one record names its business when there is more than one', async () => {
  const books = cashBooks()
  const view = await mountFinanceBooks({ url: '/finance/live/cash/accounts/' + record, page: <Accounts />,
    get: books.get })
  try {
    assert.equal(view.addressBusiness(), head)
    assert.equal(view.line(), 'head')
  } finally {
    await view.close()
  }
})

test('a receipt another business holds is shown, read and decided under that business', async () => {
  const posted: string[] = []
  const asked: string[] = []
  const row = { id: record, revision: 1, filename: 'taxi.pdf', submittedAt: '2026-11-03T10:00:00.000Z',
    state: 'sent', reason: null, entityId: branch,
    facts: { label: 'Taxi', date: '2026-11-02', money: { amount: '12.00', currency: 'GBP' }, paidBy: 'company' } }
  const ids = { organizationId: '', teamId: '' }
  const view = await mountFinanceBooks({
    url: '/finance/live/cash/receipts?tab=review&submission=' + record,
    page: <EmployeeFinancePage staff />,
    holdEntities: true,
    get: path => {
      if (!path.startsWith('/api/v1/finance/expense-review?')) return undefined
      asked.push(path)
      return { ...ids, rows: [row], more: false }
    },
    post: path => { posted.push(path) },
  })
  try {
    Object.assign(ids, { organizationId: view.organizationId, teamId: view.teamId })
    await view.answerEntities()
    assert.equal(view.line(), 'branch')
    assert.equal(view.addressBusiness(), branch)
    assert.match(asked.at(-1)!, new RegExp('entityId=' + branch))
    const accept = [...view.document.querySelectorAll('button')].find(button => button.textContent === 'Accept')
    assert.ok(accept, view.document.body.textContent ?? '')
    await view.press(accept)
    assert.deepEqual(posted, ['/api/v1/finance/expense-review/' + record + '?entityId=' + branch])
  } finally {
    await view.close()
  }
})
