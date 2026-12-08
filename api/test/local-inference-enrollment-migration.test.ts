import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Client } from 'pg'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('additive enrollment migration preserves old resources and backfills only matching host authority', async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL })
  const schema = `enrollment_${randomUUID().replaceAll('-', '')}`
  await db.connect()
  try {
    await db.query(`CREATE SCHEMA "${schema}"`)
    await db.query(`SET search_path TO "${schema}"`)
    await db.query(`CREATE TABLE local_inference_resources (
      id UUID PRIMARY KEY, organization_id UUID NOT NULL, custodian_user_id UUID NOT NULL,
      inference_source JSONB, capacity INT NOT NULL, public_key TEXT NOT NULL);
      CREATE TABLE local_inference_hosts (id UUID PRIMARY KEY, organization_id UUID NOT NULL,
      custodian_user_id UUID NOT NULL, inference_resource_id UUID, role TEXT NOT NULL, inventory JSONB)`)
    const resourceId = randomUUID(), org = randomUUID(), otherOrg = randomUUID(), owner = randomUUID()
    const hostIds = [randomUUID(), randomUUID()]
    await db.query('INSERT INTO local_inference_resources VALUES ($1,$2,$3,NULL,1,$4)',
      [resourceId, org, owner, 'preserved-public-test-key'])
    for (const [index, hostId] of hostIds.entries()) await db.query(
      "INSERT INTO local_inference_hosts VALUES ($1,$2,$3,$4,'local_weights',$5)",
      [hostId, index === 0 ? org : otherOrg, owner, resourceId, JSON.stringify([{ name: `own-${index}` }])])
    const before = (await db.query('SELECT * FROM local_inference_resources')).rows
    const inventories = (await db.query('SELECT id, inventory FROM local_inference_hosts ORDER BY id')).rows
    await db.query(await readFile(new URL(
      '../prisma/historical-test-fixtures/20261110063000_local_inference_organisation_enrollments/migration.sql', import.meta.url), 'utf8'))
    assert.deepEqual((await db.query('SELECT * FROM local_inference_resources')).rows, before)
    assert.deepEqual((await db.query('SELECT id, inventory FROM local_inference_hosts ORDER BY id')).rows, inventories)
    const rows = (await db.query('SELECT host_id, resource_id, organization_id, custodian_user_id FROM local_inference_resource_enrollments')).rows
    assert.deepEqual(rows, [{ host_id: hostIds[0], resource_id: resourceId,
      organization_id: org, custodian_user_id: owner }])
    await assert.rejects(db.query('INSERT INTO local_inference_resource_enrollments VALUES ($1,$2,$3,$4)',
      [hostIds[1], resourceId, org, owner]), /foreign key/u)
    await assert.rejects(db.query('INSERT INTO local_inference_resource_enrollments VALUES ($1,$2,$3,$4)',
      [hostIds[1], resourceId, otherOrg, randomUUID()]), /foreign key/u)
  } finally {
    await db.query('SET search_path TO public')
    await db.query(`DROP SCHEMA "${schema}" CASCADE`)
    await db.end()
  }
})
