import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { FINANCE_CURRENCY_PRECISION } from '@nessie/schemas/finance-money'

test('PostgreSQL currency precision functions match FINANCE_CURRENCY_PRECISION 1-for-1', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  for (const [currency, expectedPrecision] of Object.entries(FINANCE_CURRENCY_PRECISION)) {
    const [row] = await prisma.$queryRaw<Array<{ precision: number | null; supported: boolean }>>`
      SELECT
        public.finance_native_precision(${currency}) AS precision,
        public.finance_book_currency_supported(${currency}) AS supported
    `
    assert.equal(row?.precision, expectedPrecision, `SQL finance_native_precision(${currency}) mismatch`)
    assert.equal(row?.supported, true, `SQL finance_book_currency_supported(${currency}) must be true`)
  }
  for (const unsupported of ['XXX', 'BTC', '']) {
    const [row] = await prisma.$queryRaw<Array<{ precision: number | null; supported: boolean }>>`
      SELECT
        public.finance_native_precision(${unsupported}) AS precision,
        public.finance_book_currency_supported(${unsupported}) AS supported
    `
    assert.equal(row?.precision, null, `SQL finance_native_precision(${unsupported}) must be NULL`)
    assert.equal(row?.supported, false, `SQL finance_book_currency_supported(${unsupported}) must be false`)
  }
})
