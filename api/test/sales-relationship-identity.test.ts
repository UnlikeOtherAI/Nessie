import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

test('relationship changes fence judgments and protect multi-channel stages', { skip: !process.env.DATABASE_URL }, async () => {
  const db = new PrismaClient()
  const rollback = new Error('rollback sales identity fixture')
  try {
    const journey = await readFile(new URL('./fixtures/sales-relationship-identity.sql', import.meta.url), 'utf8')
    await assert.rejects(db.$transaction(async tx => {
      await tx.$executeRawUnsafe(journey)
      throw rollback
    }, { timeout: 30_000 }), error => error === rollback)
  } finally {
    await db.$disconnect()
  }
})
