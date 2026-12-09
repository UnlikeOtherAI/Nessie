import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const migration = readFileSync(new URL(
  '../prisma/historical-test-fixtures/20261013130000_steering_chat_receipt/migration.sql', import.meta.url,
), 'utf8')

dbTest('the chat receipt migration recovers earlier sends only for dropped inputs in their own exchange', async () => {
  const prisma = new PrismaClient()
  const schema = `steering_receipt_${randomUUID().replaceAll('-', '')}`
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`)
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`)
      await tx.$executeRawUnsafe(`CREATE TABLE runs (id uuid, thread_id uuid, reply_root_message_id uuid)`)
      await tx.$executeRawUnsafe(`CREATE TABLE run_steering_inputs
        (id uuid, run_id uuid, user_id uuid, dropped_at timestamp(3))`)
      await tx.$executeRawUnsafe(`CREATE TABLE messages
        (id uuid, client_message_id text, user_id uuid, role text, thread_id uuid,
         root_message_id uuid, created_at timestamp(3))`)
      const runId = randomUUID()
      const threadId = randomUUID()
      const userId = randomUUID()
      await tx.$executeRaw`INSERT INTO runs VALUES (${runId}::uuid, ${threadId}::uuid, NULL)`
      const ids: string[] = []
      const messageIds: string[] = []
      for (const mismatch of ['none', 'author', 'thread', 'root', 'waiting', 'role']) {
        const id = randomUUID()
        const messageId = randomUUID()
        ids.push(id)
        messageIds.push(messageId)
        const droppedAt = mismatch === 'waiting' ? null : new Date('2026-10-12T09:00:00Z')
        await tx.$executeRaw`INSERT INTO run_steering_inputs
          VALUES (${id}::uuid, ${runId}::uuid, ${userId}::uuid, ${droppedAt})`
        const author = mismatch === 'author' ? randomUUID() : userId
        const thread = mismatch === 'thread' ? randomUUID() : threadId
        const root = mismatch === 'root' ? randomUUID() : null
        const role = mismatch === 'role' ? 'assistant' : 'user'
        await tx.$executeRaw`INSERT INTO messages
          VALUES (${messageId}::uuid, ${id}, ${author}::uuid, ${role}, ${thread}::uuid,
                  ${root}::uuid, ${new Date('2026-10-12T09:01:00Z')})`
      }
      for (const statement of migration.split(';').filter((sql) => sql.trim())) {
        await tx.$executeRawUnsafe(statement)
      }
      const rows = await tx.$queryRaw<Array<{ id: string; sent_message_id: string | null; sent_to_chat_at: Date | null }>>`
        SELECT id, sent_message_id, sent_to_chat_at FROM run_steering_inputs`
      const recovered = rows.find((row) => row.id === ids[0])!
      assert.equal(recovered.sent_message_id, messageIds[0])
      assert.equal(recovered.sent_to_chat_at?.toISOString(), '2026-10-12T09:01:00.000Z')
      assert.ok(rows.filter((row) => row.id !== ids[0]).every((row) =>
        row.sent_message_id === null && row.sent_to_chat_at === null))
      for (const sql of [
        'UPDATE run_steering_inputs SET sent_to_chat_at = NULL WHERE sent_message_id IS NOT NULL',
        'UPDATE run_steering_inputs SET dropped_at = NULL WHERE sent_message_id IS NOT NULL',
      ]) {
        await tx.$executeRawUnsafe('SAVEPOINT receipt_constraint')
        await assert.rejects(tx.$executeRawUnsafe(sql), /run_steering_inputs_chat_receipt_check/)
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT receipt_constraint')
      }
      await tx.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`)
    })
  } finally {
    await prisma.$disconnect()
  }
})
