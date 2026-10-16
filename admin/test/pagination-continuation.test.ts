import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { ApiClientError, createApiClient, type ApiClient } from '@nessie/client-core'
import type { PaginationMeta } from '@nessie/schemas'
import { createPageContinuation, IncompleteInventoryError } from '../src/facades/pagination/continuation'
import { readSkillCategories } from '../src/facades/platform-skills/category-reads'
import { readWorkflowInventory } from '../src/facades/workflows/inventory'
import { findWorkflowTestInstallation } from '../src/facades/workflows/test-installation'

const meta = (nextCursor: string | null): PaginationMeta => ({
  hasMore: nextCursor !== null, nextCursor, prevCursor: null,
})

test('whole-inventory continuations require metadata and reject missing, empty and cyclic tokens', () => {
  for (const invalid of [undefined, { ...meta(null), hasMore: true }, meta(''), meta('  '),
    { ...meta('unexpected'), hasMore: false }]) {
    assert.throws(() => createPageContinuation()(invalid), IncompleteInventoryError)
  }
  const next = createPageContinuation()
  assert.equal(next(meta('A')), 'A')
  assert.equal(next(meta('B')), 'B')
  assert.throws(() => next(meta('A')), IncompleteInventoryError)
  assert.equal(createPageContinuation()(meta('A')), 'A', 'a refetch gets an independent walk')
})

test('trigger setup reads 137 options in bounded pages, including a valid empty continuation', async () => {
  const paths: string[] = []
  const options = Array.from({ length: 137 }, (_, id) => ({ id }))
  const api = { getPage: async (path: string) => {
    paths.push(path)
    const query = new URL(path, 'https://fixture.test').searchParams
    assert.equal(query.get('limit'), '100')
    return !query.has('cursor') ? { data: options.slice(0, 100), meta: meta('empty') }
      : query.get('cursor') === 'empty' ? { data: [], meta: meta('last') }
        : { data: options.slice(100), meta: meta(null) }
  } } as unknown as ApiClient
  assert.deepEqual(await readWorkflowInventory(api, '/api/workflows'), options)
  assert.equal(paths.length, 3)
})

test('Designer looks up only its saved template and finds an active installation beyond the first 100', async () => {
  const templateId = 'saved-template'
  const paths: string[] = []
  const rows = Array.from({ length: 137 }, (_, index) => ({ id: String(index), workflowTemplateId: templateId,
    active: index === 136, status: 'active' }))
  const api = { getPage: async (path: string) => {
    paths.push(path)
    const query = new URL(path, 'https://fixture.test').searchParams
    assert.equal(query.get('workflowTemplateId'), templateId)
    assert.equal(query.get('limit'), '100')
    return query.has('cursor') ? { data: rows.slice(100), meta: meta(null) }
      : { data: rows.slice(0, 100), meta: meta('after-100') }
  } } as unknown as ApiClient
  assert.equal((await findWorkflowTestInstallation(api, templateId))?.id, '136')
  assert.equal(paths.length, 2)
})

test('Designer never treats failed continuation as evidence that an install is missing', async () => {
  let reads = 0
  const api = { getPage: async () => { reads++; return { data: [], meta: meta('same') } } } as unknown as ApiClient
  await assert.rejects(findWorkflowTestInstallation(api, 'saved-template'), IncompleteInventoryError)
  assert.equal(reads, 2)
})

test('Designer rejects malformed installation items through the real response validator', async () => {
  const templateId = 'e9000000-0000-4000-8000-000000000201'
  const row = { id: 'e9000000-0000-4000-8000-000000000202', workflowTemplateId: templateId,
    workflowTemplateVersion: 1, organizationId: 'e9000000-0000-4000-8000-000000000203',
    active: true, status: 'active', createdAt: '2026-10-16T09:00:00Z', updatedAt: '2026-10-16T09:00:00Z',
    createdByActorId: 'fixture-subject', createdByActorType: 'user' }
  let item: Record<string, unknown> = row
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ data: [item], meta: meta(null) }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const api = createApiClient({ baseUrl: `http://127.0.0.1:${address.port}`, token: null })
    assert.equal((await findWorkflowTestInstallation(api, templateId))?.id, row.id,
      'older valid responses keep the shared schema defaults')
    for (const missing of ['active', 'workflowTemplateId']) {
      item = { ...row }
      delete item[missing]
      await assert.rejects(findWorkflowTestInstallation(api, templateId), error =>
        error instanceof ApiClientError && error.code === 'INVALID_RESPONSE', missing)
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})

test('both skill-category entry points follow empty pages and reject missing metadata', async () => {
  for (const path of ['/api/platform-skills/categories', '/api/agents/agent/skills/categories']) {
    let reads = 0
    const api = { getPage: async (request: string) => {
      assert.ok(request.startsWith(path + '?'))
      assert.equal(new URL(request, 'https://fixture.test').searchParams.get('limit'), '50')
      reads++
      return { data: [], meta: meta(reads === 1 ? 'next' : null) }
    } } as unknown as ApiClient
    assert.deepEqual(await readSkillCategories(api, path), [])
    assert.equal(reads, 2)
    await assert.rejects(readSkillCategories({ getPage: async () => ({ data: [] }) } as unknown as ApiClient, path),
      IncompleteInventoryError)
  }
})
