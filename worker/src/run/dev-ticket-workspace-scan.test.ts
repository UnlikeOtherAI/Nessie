import test from 'node:test'
import assert from 'node:assert/strict'
import { DevT3Error, DevT3ProjectUnlisted } from '@nessie/mcp-manage'
import { mapBounded, matchingProjects, type TicketWorkspace } from './dev-ticket-workspace.js'

const stockRoute: TicketWorkspace = {
  organizationId: '00000000-0000-4000-8000-000000000001',
  teamId: '00000000-0000-4000-8000-000000000002',
  projectId: '00000000-0000-4000-8000-000000000003',
  machineId: '00000000-0000-4000-8000-000000000004',
  environmentId: '00000000-0000-4000-8000-000000000005',
  revision: '00000000-0000-4000-8000-000000000006',
  t3ProjectId: '',
  repository: {
    provider: 'github',
    host: 'github.com',
    repositoryId: '42',
    repository: 'UnlikeOtherAI/ERP',
    base: 'main',
    draft: true,
    publisher: 'rafiki270',
  },
  providers: [],
  installed: [],
  isolation: 'stock',
}

test('mapBounded preserves input order and respects concurrency limit', async () => {
  let active = 0
  let maxActive = 0
  const items = [40, 10, 30, 5, 20, 1]
  const out = await mapBounded(items, 2, async (delayMs) => {
    active++
    maxActive = Math.max(maxActive, active)
    await new Promise(resolve => setTimeout(resolve, delayMs))
    active--
    return delayMs * 2
  })
  assert.deepEqual(out, [80, 20, 60, 10, 40, 2])
  assert.ok(maxActive <= 2)
})

test('mapBounded stops scheduling remaining items after the first failure', async () => {
  const started: number[] = []
  await assert.rejects(
    mapBounded([0, 1, 2, 3, 4, 5], 2, async (item) => {
      started.push(item)
      await new Promise(resolve => setTimeout(resolve, item === 0 ? 5 : 25))
      if (item === 0) throw new Error('boom')
      return item
    }),
    /boom/,
  )
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.deepEqual(started, [0, 1])
})

test('matchingProjects skips unlisted projects and stops on unreachable errors', async () => {
  const seen: string[] = []
  const matched = await matchingProjects(stockRoute, {
    projectRead: async (id) => {
      seen.push(id)
      if (id === 'unlisted') throw new DevT3ProjectUnlisted()
      return { id, defaultModelSelection: null, repositoryMatches: id === 'match-a' || id === 'match-b' }
    },
  }, ['match-a', 'unlisted', 'other', 'match-b'])
  assert.deepEqual(matched.map(r => r.t3ProjectId), ['match-a', 'match-b'])
  assert.deepEqual(seen, ['match-a', 'unlisted', 'other', 'match-b'])

  const startedOnFail: string[] = []
  await assert.rejects(
    matchingProjects(stockRoute, {
      projectRead: async (id) => {
        startedOnFail.push(id)
        if (id === 'p1') throw new DevT3Error('unreachable')
        await new Promise(resolve => setTimeout(resolve, 30))
        return { id, defaultModelSelection: null, repositoryMatches: false }
      },
    }, ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']),
    { state: 'unreachable' },
  )
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.ok(startedOnFail.length <= 4, `expected at most 4 started, got ${startedOnFail.length}`)
})
