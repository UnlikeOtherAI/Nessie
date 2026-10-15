import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

import { PrismaClient, type Prisma } from '@prisma/client'
import { createPgPool } from '@nessie/runtime'

import { syncOwnedCatalog } from '../src/owned-catalog/sync.js'
import { catalogMaterialDigest } from '../src/owned-catalog/material.js'
import { presentAppDetail, presentAppSummary } from '../src/apps/app-presenter.js'
import { catalogFixture, snapshotFixture } from './owned-catalog-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('public catalog projection is atomic, fenced and preserves explicit local decisions', async () => {
  const database = new URL(process.env.DATABASE_URL!)
  assert.ok(process.env.CI || /catalog|test|ci/.test(database.pathname), 'Use a dedicated catalog test database')
  const prisma = new PrismaClient()
  const pool = createPgPool(process.env.DATABASE_URL!, { max: 2 })
  const suffix = randomUUID()
  const ownedId = `registry:com.example/${suffix}`
  const runIds: string[] = []
  const snapshot = snapshotFixture(1, suffix)
  const options = { force: true, fetchSnapshot: async () => snapshot,
    assertEndpointSafe: async () => true, onStarted: (id: string) => runIds.push(id),
  }
  try {
    const first = await syncOwnedCatalog(prisma, options)
    assert.equal(first.outcome, 'complete')
    assert.equal(first.serversCreated, 1)
    const original = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { ownedCatalogId: ownedId } })
    assert.equal(original.nessieApproved, false)
    assert.equal(original.madeByNessie, false)
    const locallyClassified = presentAppSummary({ ...original, integratedProducts: [] }, {
      classification: 'nessie_approved', connectionStatuses: [], locks: [], serverUnreachable: false,
    })
    assert.equal(locallyClassified.classification, 'nessie_approved')
    assert.equal(locallyClassified.nessieApproved, false)

    // At the expiry boundary, one response must never pair a positive badge with no review.
    const approval = { ...JSON.parse(catalogFixture('approval')) as Record<string, unknown>,
      materialDigest: original.ownedCatalogMaterialDigest,
      evidenceUrl: 'https://github.com/UnlikeOtherAI/nessie-mcp-catalog/blob/main/reviews/fixture.json',
      decisionUrl: 'https://github.com/UnlikeOtherAI/nessie-mcp-catalog/pull/1',
    }
    const expiry = Date.parse(String(approval.expiresAt))
    const originalClock = Date.now
    let reads = 0
    Date.now = () => reads++ === 0 ? expiry - 1 : expiry
    try {
      const summary = presentAppSummary({ ...original, integratedProducts: [], nessieApproved: true,
        ownedCatalogEvidence: { trusted: true, approval, remoteId: 'primary', authDeclared: true },
      }, { connectionStatuses: [], locks: [], serverUnreachable: false })
      assert.equal(summary.nessieApproved, true)
      assert.equal(summary.nessieApproved, Boolean(summary.nessieApproval))
    } finally { Date.now = originalClock }

    const again = await syncOwnedCatalog(prisma, options)
    assert.equal(again.serversCreated, 0)
    assert.equal(again.serversUpdated, 0)
    assert.equal((await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { ownedCatalogId: ownedId } })).id,
      original.id)

    // Explicitly empty copy is a decision, not an unset value. Material edits invalidate approval immediately.
    await prisma.mcpCatalogEntry.update({ where: { id: original.id }, data: {
      label: '', description: '', nessieApproved: true,
      sourceUrl: 'https://local.example.com/about',
      curatedFields: ['displayName'], endorsedDigest: 'a'.repeat(64),
      defaultTransportConfig: { transport: 'http', url: 'https://local.example.com/mcp' },
    } })
    assert.equal((await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: original.id } })).nessieApproved,
      false)
    snapshot.manifest.sequence = 2
    snapshot.manifest.catalogSha256 = '2'.repeat(64)
    snapshot.entries[0]!.metadata.displayName = 'New upstream name'
    snapshot.entries[0]!.metadata.documentationUrl = 'https://local.example.com/about'
    snapshot.entries[0]!.remotes[0]!.url = 'https://changed.example.com/mcp'
    snapshot.entries[0]!.materialDigest = catalogMaterialDigest(snapshot.entries[0]!)
    assert.equal((await syncOwnedCatalog(prisma, options)).outcome, 'complete')
    const updated = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: original.id } })
    assert.equal(updated.label, '')
    assert.equal(updated.description, '')
    assert.equal(updated.displayName, original.displayName, 'Explicit same-value curation remains local')
    assert.equal(updated.endorsedDigest, null, 'Changed catalog text revokes the old local endorsement')
    assert.equal(updated.curationRevision, original.curationRevision + 1)
    assert.deepEqual(updated.defaultTransportConfig, { transport: 'http', url: 'https://local.example.com/mcp' })
    assert.equal(updated.slug, original.slug)

    snapshot.manifest.sequence = 1
    assert.equal((await syncOwnedCatalog(prisma, options)).outcome, 'failed')
    assert.equal((await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: original.id } })).ownedCatalogSequence,
      2n)
    snapshot.manifest.sequence = 2
    snapshot.manifest.catalogSha256 = '3'.repeat(64)
    assert.equal((await syncOwnedCatalog(prisma, options)).outcome, 'failed')

    const peer = await pool.connect()
    await peer.query("SELECT pg_advisory_lock(hashtextextended('mcp-registry-sync',0))")
    snapshot.manifest.sequence = 3
    snapshot.entries[0]!.metadata.documentationUrl = 'https://changed.example.com/about'
    try { assert.equal((await syncOwnedCatalog(prisma, options)).outcome, 'contended') }
    finally {
      await peer.query("SELECT pg_advisory_unlock(hashtextextended('mcp-registry-sync',0))")
      peer.release()
    }

    // Fail after projection writes but before the successful watermark. The transaction must roll back both.
    const broken = {
      mcpRegistrySyncRun: prisma.mcpRegistrySyncRun,
      $transaction: (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        prisma.$transaction(async (tx) => callback(new Proxy(tx, {
          get: (target, key) => key === 'mcpRegistrySyncRun'
            ? { findFirst: tx.mcpRegistrySyncRun.findFirst, update: async () => { throw new Error('fixture failure') } }
            : Reflect.get(target, key),
        }))),
    } as unknown as PrismaClient
    assert.equal((await syncOwnedCatalog(broken, options)).outcome, 'failed')
    assert.equal((await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: original.id } })).ownedCatalogSequence,
      2n)
    assert.equal((await syncOwnedCatalog(prisma, options)).outcome, 'complete')
    assert.equal((await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: original.id } })).sourceUrl,
      'https://local.example.com/about')
    assert.equal((await prisma.mcpRegistrySyncRun.findUniqueOrThrow({ where: { id: runIds.at(-1)! } })).outcome,
      'complete')

    snapshot.entries[0]!.lifecycle = 'withdrawn'
    snapshot.manifest.sequence = 4
    assert.equal((await syncOwnedCatalog(prisma, options)).outcome, 'complete')
    const withdrawn = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: original.id } })
    assert.equal(withdrawn.ownedCatalogLifecycle, 'withdrawn')
    const returning = presentAppDetail({ ...withdrawn, integratedProducts: [] }, {
      connectionStatuses: ['connected'], locks: [], serverUnreachable: false,
      canEditTransport: false, agentsWithAccess: [], capabilities: { tools: [] }, connections: [], lockScopes: [],
    })
    assert.equal(returning.state, 'connected')
    assert.equal(returning.availableForNewConnections, false)
    await assert.rejects(prisma.mcpCatalogEntry.update({ where: { id: original.id }, data: {
      ownedCatalogSequence: 1n,
    } }))
  } finally {
    await prisma.mcpCatalogEntry.deleteMany({ where: { ownedCatalogId: ownedId } })
    await prisma.mcpRegistrySyncRun.deleteMany({ where: { id: { in: runIds } } })
    await prisma.$disconnect()
    await pool.end()
  }
})
