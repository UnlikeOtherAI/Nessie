import assert from 'node:assert/strict'
import test from 'node:test'

import {
  fetchOwnedCatalog, validateOwnedCatalog, parseCatalogLocation,
} from '../src/owned-catalog/client.js'
import { NESSIE_CATALOG_REPOSITORY_ID } from '@nessie/schemas/owned-catalog-wire'
import { effectiveNessieApproval, effectiveNessieAuthorship } from '../src/owned-catalog/material.js'
import { catalogFixture, snapshotFixture } from './owned-catalog-fixture.js'

test('publisher frozen wire fixtures validate without translating identity or material', () => {
  const value = validateOwnedCatalog(JSON.parse(catalogFixture('manifest')) as unknown, catalogFixture('catalog'))
  assert.equal(value.entries[0]?.id, 'registry:com.example/weather')
  assert.equal(value.entries[0]?.nessieApproved, false)
})

test('digest, count, duplicate identities and undeclared provenance fail before projection', () => {
  const manifest = JSON.parse(catalogFixture('manifest')) as Record<string, unknown>
  assert.throws(() => validateOwnedCatalog(manifest, catalogFixture('catalog') + ' '), /digest/)
  assert.throws(() => validateOwnedCatalog({ ...manifest, entryCount: 2 }, catalogFixture('catalog')), /count/)
  assert.throws(() => validateOwnedCatalog({ ...manifest, complete: false }, catalogFixture('catalog')))
})

test('artifact URL admits only credential-free public GitHub publication paths', () => {
  for (const url of ['http://raw.githubusercontent.com/a/b/main/dist/manifest.json',
    'https://user:secret@raw.githubusercontent.com/a/b/main/dist/manifest.json',
    'https://localhost/dist/manifest.json',
    'https://raw.githubusercontent.com/a/b/main/dist/manifest.json?token=secret']) {
    assert.throws(() => parseCatalogLocation(url))
  }
})

test('fetch resolves both artifacts at one immutable SHA and pins endorsement to repository id', async () => {
  const urls: string[] = []
  let repositoryId = NESSIE_CATALOG_REPOSITORY_ID
  const fetchImpl = async (url: URL): Promise<Response> => {
    urls.push(url.toString())
    if (url.pathname.endsWith('/commits')) {
      assert.equal(url.searchParams.get('per_page'), '1')
      return Response.json([{ sha: 'b'.repeat(40) }])
    }
    if (url.hostname === 'api.github.com') return Response.json({
      id: repositoryId, full_name: 'UnlikeOtherAI/nessie-mcp-catalog', private: false,
    })
    return new Response(catalogFixture(url.pathname.endsWith('manifest.json') ? 'manifest' : 'catalog'))
  }
  assert.equal((await fetchOwnedCatalog({ fetchImpl })).trusted, true)
  assert.ok(urls.slice(2).every((url) => url.includes('/' + 'b'.repeat(40) + '/dist/')))
  repositoryId += 1
  assert.equal((await fetchOwnedCatalog({ fetchImpl })).trusted, false)
})

test('oversized responses stop before JSON parsing', async () => {
  await assert.rejects(fetchOwnedCatalog({ fetchImpl: async () => new Response('{}', {
    headers: { 'content-length': String(100 * 1024 * 1024) },
  }) }), /byte limit/)
})

test('approval requires current evidence, exact material and the selected tested configuration', () => {
  const snapshot = snapshotFixture()
  const entry = snapshot.entries[0]!
  const approval = { ...JSON.parse(catalogFixture('approval')) as Record<string, unknown>,
    materialDigest: entry.materialDigest,
    evidenceUrl: 'https://github.com/UnlikeOtherAI/nessie-mcp-catalog/blob/main/reviews/fixture.json',
    decisionUrl: 'https://github.com/UnlikeOtherAI/nessie-mcp-catalog/pull/1',
  }
  const row = { nessieApproved: true, ownedCatalogMaterialDigest: entry.materialDigest,
    distribution: 'remote' as const,
    ownedCatalogEvidence: { approval, trusted: true, remoteId: 'primary', authDeclared: true },
  }
  const now = Date.parse('2026-10-14T00:00:00Z')
  assert.ok(effectiveNessieApproval(row, now))
  assert.equal(effectiveNessieApproval(row, Date.parse('2026-10-26T00:00:00Z')), null)
  assert.equal(effectiveNessieApproval({ ...row, ownedCatalogMaterialDigest: '0'.repeat(64) }, now), null)
  assert.equal(effectiveNessieApproval({ ...row, ownedCatalogEvidence: {
    ...row.ownedCatalogEvidence, remoteId: 'untested',
  } }, now), null)
  assert.equal(effectiveNessieApproval({ ...row, ownedCatalogEvidence: {
    ...row.ownedCatalogEvidence, trusted: false,
  } }, now), null)
  assert.equal(effectiveNessieApproval({ ...row, ownedCatalogEvidence: {
    ...row.ownedCatalogEvidence, authDeclared: false,
  } }, now), null)
})

test('authorship is independent of approval and must name the precise owned component', () => {
  const row = { madeByNessie: true, ownedCatalogId: 'remote:fixture', ownedCatalogEvidence: {
    trusted: true, authorship: {
      componentId: 'remote:fixture', repositoryUrl: 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie', revision: 'abc',
      evidenceUrl: 'https://github.com/UnlikeOtherAI/nessie-mcp-catalog/blob/main/reviews/authorship.json',
      decisionUrl: 'https://github.com/UnlikeOtherAI/nessie-mcp-catalog/pull/1',
    },
  } }
  assert.equal(effectiveNessieAuthorship(row), true)
  assert.equal(effectiveNessieAuthorship({ ...row, ownedCatalogId: 'remote:other' }), false)
})
