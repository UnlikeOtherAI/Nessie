import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import pg from 'pg'

const migration = (name: string) => readFile(new URL(`../prisma/historical-test-fixtures/${name}/migration.sql`, import.meta.url), 'utf8')

test('upgrading published receipt originals keeps an attachment and an inline original', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  const schema = `receipt_upgrade_${randomUUID().replaceAll('-', '')}`
  const file = randomUUID()
  const storedReceipt = randomUUID()
  const inlineReceipt = randomUUID()
  const storedHash = createHash('sha256').update('Synthetic file already held in storage').digest('hex')
  const inline = Buffer.from('Synthetic inline receipt')
  const inlineHash = createHash('sha256').update(inline).digest('hex')
  let created = false
  await client.connect()
  try {
    await client.query(`CREATE SCHEMA "${schema}"`)
    created = true
    await client.query(`SET search_path TO "${schema}", pg_catalog`)
    await client.query(`
      CREATE TABLE attachments (id uuid PRIMARY KEY);
      CREATE TABLE finance_cash_receipts (
        id uuid PRIMARY KEY, original bytea NOT NULL, original_sha256 varchar(64) NOT NULL,
        CONSTRAINT finance_cash_receipts_original_sha256_check CHECK (original_sha256 = encode(sha256(original), 'hex'))
      );
      CREATE TABLE finance_cash_statements (id uuid PRIMARY KEY, original bytea NOT NULL);
    `)
    await client.query(await migration('20261127060000_finance_cash_accounted_originals'))
    await client.query('INSERT INTO attachments (id) VALUES ($1)', [file])
    await client.query(`
      INSERT INTO finance_cash_receipts (id, original, original_sha256, original_attachment_id)
      VALUES ($1, NULL, $2, $3), ($4, $5, $6, NULL)
    `, [storedReceipt, storedHash, file, inlineReceipt, inline, inlineHash])
    await client.query(await migration('20261127161000_finance_receipt_original_files'))
    // An original cannot have a second holder or a stored digest without its attachment.
    for (const branchAttachment of [file, null]) {
      await assert.rejects(client.query(`
        INSERT INTO finance_cash_receipts (id, original, original_sha256, attachment_id, stored_sha256)
        VALUES ($1, $2, $3, $4, $5)
      `, [randomUUID(), inline, inlineHash, branchAttachment, 'sha256:' + inlineHash]), {
        code: '23514', constraint: 'finance_cash_receipts_original_custody_check',
      })
    }
    await client.query(await migration('20261127161001_finance_receipt_original_custody'))
    const { rows } = await client.query(`
      SELECT id, original, original_sha256, original_attachment_id, stored_sha256 FROM finance_cash_receipts
    `)
    assert.equal(rows.length, 2)
    assert.deepEqual(rows.find(row => row.id === storedReceipt), {
      id: storedReceipt, original: null, original_sha256: storedHash, original_attachment_id: file, stored_sha256: null,
    })
    assert.deepEqual(rows.find(row => row.id === inlineReceipt), {
      id: inlineReceipt, original: inline, original_sha256: inlineHash,
      original_attachment_id: null, stored_sha256: null,
    })
  } finally {
    try {
      if (created) {
        await client.query('ROLLBACK')
        await client.query(`DROP SCHEMA "${schema}" CASCADE`)
      }
    } finally { await client.end() }
  }
})
