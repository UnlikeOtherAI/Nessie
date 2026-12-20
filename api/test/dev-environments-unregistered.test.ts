import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { SecretResolver } from '@nessie/mcp-manage'

import { devEnvironments, formatUnregisteredDevEnvironments } from '../src/services/dev-environments.js'

test('formatUnregisteredDevEnvironments identifies connections by account label, host, or deterministic suffix', () => {
  assert.deepEqual(
    formatUnregisteredDevEnvironments([
      { id: '1', accountLabel: '', transportConfig: { url: 'https://dictator.example.test/mcp' } },
      { id: '2', accountLabel: '', transportConfig: { url: 'https://maxis.example.test/mcp' } },
    ]),
    [
      { instanceId: '1', label: 'T3 Code (dictator.example.test)' },
      { instanceId: '2', label: 'T3 Code (maxis.example.test)' },
    ],
  )

  assert.deepEqual(
    formatUnregisteredDevEnvironments([
      { id: '1', accountLabel: 'Work', transportConfig: { url: 'https://a.example.test/mcp' } },
      { id: '2', accountLabel: 'Work', transportConfig: { url: 'https://b.example.test/mcp' } },
    ]),
    [
      { instanceId: '1', label: 'Work (a.example.test)' },
      { instanceId: '2', label: 'Work (b.example.test)' },
    ],
  )

  assert.deepEqual(
    formatUnregisteredDevEnvironments([
      { id: '1', accountLabel: '', transportConfig: {} },
      { id: '2', accountLabel: '', transportConfig: {} },
    ]),
    [
      { instanceId: '1', label: 'T3 Code (#1)' },
      { instanceId: '2', label: 'T3 Code (#2)' },
    ],
  )
})

test('devEnvironments queries only active personal T3 Code instances for unregistered banners', async () => {
  let queriedWhere: Record<string, unknown> | undefined
  const prisma = {
    devEnvironment: {
      findMany: async () => [],
    },
    mcpServerInstance: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        queriedWhere = args.where
        return [
          {
            id: '00000000-0000-4000-8000-000000000001',
            accountLabel: '',
            transportConfig: { url: 'https://dictator.example.test/mcp' },
          },
        ]
      },
    },
  } as unknown as PrismaClient

  const result = await devEnvironments(
    prisma,
    {} as SecretResolver,
    { organizationId: 'org-1', teamId: 'team-1', userId: 'user-1', uoaMembershipVerified: true },
  )

  assert.equal(queriedWhere?.lifecycleState, 'active')
  assert.deepEqual(result.unregistered, [
    { instanceId: '00000000-0000-4000-8000-000000000001', label: 'T3 Code (dictator.example.test)' },
  ])
})
