import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  FinanceExchangeRateValueSchema, FinanceReportingRequestSchema, FinanceReportingSettingsSchema,
  type FinanceExchangeRate,
} from '@nessie/schemas/finance-reporting'
import { financeRateBook, loadFinanceRateBook } from '../src/services/finance-reporting/exchange.js'

const date = '2024-02-29'
const exchange = (change: Partial<FinanceExchangeRate> = {}): FinanceExchangeRate => ({
  id: randomUUID(), from: 'KWD', to: 'JPY', date, rate: '0.5', source: 'Test settlement statement',
  revision: 1, supersedesId: null, recordedAt: '2024-03-01T00:00:00.000Z', ...change,
})

test('reporting preferences accept recurring calendar dates and reject leap-dependent year starts', () => {
  const settings = { currency: null, timezone: 'UTC', yearStartMonth: 2, yearStartDay: 28 }
  assert.deepEqual(FinanceReportingSettingsSchema.parse(settings), settings)
  assert.equal(FinanceReportingSettingsSchema.safeParse({ ...settings, yearStartDay: 29 }).success, false)
  const impossible = { ...settings, yearStartMonth: 4, yearStartDay: 31 }
  assert.equal(FinanceReportingSettingsSchema.safeParse(impossible).success, false)
  assert.equal(FinanceReportingSettingsSchema.safeParse({ ...settings, timezone: 'Mars/Olympus' }).success, false)
  const command = { action: 'rate', from: 'KWD', to: 'KWD', date, rate: '1', source: 'Test', expectedRateId: null }
  const key = randomUUID()
  assert.equal(FinanceReportingRequestSchema.safeParse({ key, command }).success, false)
  assert.equal(FinanceReportingRequestSchema.safeParse({ key, command: { ...command, to: 'JPY', source: '' } }).success, false)
  assert.equal(FinanceReportingRequestSchema.safeParse({ key, command: { ...command, to: 'JPY' } }).success, true)
})

test('manual rates preserve exact decimal input without permitting zero, exponents or excess precision', () => {
  assert.equal(FinanceExchangeRateValueSchema.parse('0.000000000001'), '0.000000000001')
  assert.equal(FinanceExchangeRateValueSchema.parse('20.0000'), '20')
  for (const rate of ['0', '-1', '1e-8', '0.0000000000001', '10000000000']) {
    assert.equal(FinanceExchangeRateValueSchema.safeParse(rate).success, false)
  }
})

test('the exact directed rate uses the latest saved revision and rounds signed currency minor units once', () => {
  const prior = exchange()
  const latest = exchange({ rate: '2.5', revision: 2, supersedesId: prior.id })
  const rates = financeRateBook([latest, prior])
  assert.deepEqual(rates.convert({ currency: 'KWD', amount: '-1.000' }, 'JPY', date), {
    status: 'converted', money: { currency: 'JPY', amount: '-3' }, rate: latest,
  })
  assert.deepEqual(rates.convert({ currency: 'KWD', amount: '1' }, 'KWD', date), {
    status: 'same_currency', money: { currency: 'KWD', amount: '1.000' },
  })
  assert.deepEqual(rates.convert({ currency: 'JPY', amount: '2' }, 'KWD', date), { status: 'missing_rate' })
  assert.deepEqual(rates.convert({ currency: 'KWD', amount: '2' }, 'JPY', '2024-02-28'), { status: 'missing_rate' })
  assert.deepEqual(rates.convert({ currency: 'KWD', amount: '999999999999999999' }, 'JPY', date), { status: 'out_of_range' })
})

test('the rate book reads the current immutable revision in the selected cash book', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const db = new PrismaClient()
  const undo = new Error('End isolated exchange rate test')
  try {
    await assert.rejects(db.$transaction(async tx => {
      const organization = await tx.organization.create({ data: {} })
      const project = await tx.project.create({ data: { organizationId: organization.id, name: 'Rate book check' } })
      const team = await tx.team.create({ data: { projectId: project.id } })
      const otherTeam = await tx.team.create({ data: { projectId: project.id } })
      const book = await tx.financeCashBook.create({ data: { organizationId: organization.id, teamId: team.id } })
      const otherBook = await tx.financeCashBook.create({ data: {
        organizationId: organization.id, teamId: otherTeam.id,
      } })
      const pair = { bookId: book.id, fromCurrency: 'GBP', toCurrency: 'CZK',
        effectiveOn: new Date(date + 'T00:00:00Z'), source: 'Test statement' }
      const previous = await tx.financeExchangeRate.create({ data: { ...pair, rate: '26', revision: 1 } })
      const current = await tx.financeExchangeRate.create({ data: { ...pair, rate: '27.125',
        revision: 2, supersedesId: previous.id } })
      const input = { currency: 'GBP', amount: '2' } as const
      const selected = await loadFinanceRateBook(tx, book.id, date, date)
      const converted = selected.convert(input, 'CZK', date)
      assert.ok(converted.status === 'converted')
      assert.deepEqual(converted.money, { currency: 'CZK', amount: '54.25' })
      assert.equal(converted.rate.id, current.id)
      assert.equal(converted.rate.supersedesId, previous.id)
      assert.equal(await tx.financeExchangeRate.count({ where: { bookId: book.id } }), 2)
      const other = await loadFinanceRateBook(tx, otherBook.id, date, date)
      assert.deepEqual(other.convert(input, 'CZK', date), { status: 'missing_rate' })
      await tx.$executeRaw`SAVEPOINT rate_history_update`
      await assert.rejects(tx.financeExchangeRate.update({ where: { id: previous.id }, data: { rate: '25' } }),
        /Finance exchange rate revisions are immutable/)
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT rate_history_update`
      throw undo
    }, { timeout: 30000 }), error => error === undo)
  } finally { await db.$disconnect() }
})
