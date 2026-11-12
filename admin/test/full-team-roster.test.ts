import assert from 'node:assert/strict'
import test from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import { readFullTeamRoster } from '../src/facades/users/full-team-roster.js'

const page = (subjects: string[], hasMore: boolean, nextCursor: string | null = null) => ({
  data: { items: subjects.map(uoaSub => ({ uoaSub, userId: `local-${uoaSub}` })), permissions: {} },
  meta: { hasMore, nextCursor, prevCursor: null },
})
const client = (getPage: (url: string) => Promise<unknown>) => ({ getPage }) as Pick<ApiClient, 'getPage'>

test('sharing and signature selectors include the 101st person from the next page', async () => {
  const calls: string[] = []
  const result = await readFullTeamRoster(client(async url => {
    calls.push(url)
    return calls.length === 1
      ? page(Array.from({ length: 100 }, (_, i) => `person-${i}`), true, 'next/page')
      : page(['person-100'], false)
  }), 'ACTIVE')
  assert.equal(result.length, 101)
  assert.equal(result[100]?.userId, 'local-person-100')
  assert.deepEqual(calls, ['/api/team/members?status=ACTIVE&limit=100',
    '/api/team/members?status=ACTIVE&limit=100&cursor=next%2Fpage'])
})

test('incomplete metadata and repeated cursors never return the first page as a full roster', async () => {
  for (const response of [page(['ada'], true), { data: page(['ada'], false).data }]) {
    await assert.rejects(readFullTeamRoster(client(async () => response), 'ACTIVE'), /incomplete/)
  }
  let calls = 0
  await assert.rejects(readFullTeamRoster(client(async () => page([`person-${calls++}`], true, 'same')), 'all'),
    /incomplete/)
  assert.equal(calls, 2)
})

test('a later-page refusal cannot expose a partial roster and recovery starts at the first page', async () => {
  let revoked = true
  const api = client(async url => {
    if (!url.includes('cursor=')) return page(['ada'], true, 'next')
    if (revoked) throw new Error('UOA_ACCESS_REVOKED')
    return page(['maya'], false)
  })
  await assert.rejects(readFullTeamRoster(api, 'ACTIVE'), /UOA_ACCESS_REVOKED/)
  revoked = false
  assert.deepEqual((await readFullTeamRoster(api, 'ACTIVE')).map(person => person.uoaSub), ['ada', 'maya'])
})

test('duplicate people and a roster beyond the bounded page count fail explicitly', async () => {
  let count = 0
  await assert.rejects(readFullTeamRoster(client(async () => page(['ada'], ++count < 2, 'next')), 'ACTIVE'),
    /repeated/)
  count = 0
  await assert.rejects(readFullTeamRoster(client(async () => {
    count += 1
    return page([`person-${count}`], true, `cursor-${count}`)
  }), 'all'), /incomplete/)
  assert.equal(count, 50)
})
