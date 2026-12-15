// `integration.product.updated` (docs/plans/2026-09-28-deepcrm-agent-tools/
// tool-sync.md step 7; verification case 46): a team's DeepCRM changed since
// the page loaded, and an open Access tab or app page must redraw. This pins
// the three halves — the reads the frame makes stale, against a real query
// client; another product's frame reading nothing again; and the handler
// actually wired into the shell's socket.

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { QueryClient } from '@tanstack/react-query'
import { WsServerMessageSchema } from '@nessie/schemas'

import {
  INTEGRATION_PRODUCT_UPDATED_EVENT,
  invalidateAfterProductUpdate,
  productUpdateFromFrame,
  useDeepCrmProductEvents,
} from '../src/facades/integrations/deep-crm-events.js'
import {
  deepCrmAgentToolsKey,
  deepCrmToolGroupsKey,
} from '../src/facades/integrations/deep-crm-hooks.js'
import { integratedProductsKey, mcpKeys } from '../src/facades/integrations/keys.js'

const viewer = { organizationId: randomUUID(), teamId: randomUUID(), userId: randomUUID() }
const readinessKey = integratedProductsKey({ ...viewer, isOrganizationAdmin: true })
const agentToolsKey = deepCrmAgentToolsKey(viewer, randomUUID())
const groupsKey = deepCrmToolGroupsKey(viewer)
const unrelatedKey = ['agents'] as const

const seeded = (): QueryClient => {
  const queryClient = new QueryClient()
  for (const key of [readinessKey, agentToolsKey, groupsKey, mcpKeys.tools, unrelatedKey]) {
    queryClient.setQueryData(key, { seeded: true })
  }
  return queryClient
}

const invalidated = (queryClient: QueryClient, key: readonly unknown[]): boolean =>
  queryClient.getQueryState(key)?.isInvalidated === true

test('a DeepCRM frame makes the readiness, every agent\'s tools, the About groups and the registry stale', () => {
  const queryClient = seeded()
  invalidateAfterProductUpdate(queryClient, { productSlug: 'deep-crm', teamId: viewer.teamId })
  assert.equal(invalidated(queryClient, readinessKey), true, 'the app page and Clients line redraw')
  assert.equal(invalidated(queryClient, agentToolsKey), true, 'an open Access tab redraws')
  assert.equal(invalidated(queryClient, groupsKey), true, 'the About tab redraws')
  assert.equal(invalidated(queryClient, mcpKeys.tools), true)
  assert.equal(invalidated(queryClient, unrelatedKey), false, 'nothing else is read again')
  queryClient.clear()
})

test('another product\'s frame reads nothing again', () => {
  const queryClient = seeded()
  invalidateAfterProductUpdate(queryClient, { productSlug: 'deep-water', teamId: viewer.teamId })
  for (const key of [readinessKey, agentToolsKey, groupsKey, mcpKeys.tools]) {
    assert.equal(invalidated(queryClient, key), false)
  }
  queryClient.clear()
})

test('the shell\'s socket parses the frame the API publishes and hands it to the handler', () => {
  const frame = WsServerMessageSchema.safeParse({
    type: 'event',
    event: INTEGRATION_PRODUCT_UPDATED_EVENT,
    data: { productSlug: 'deep-crm', teamId: viewer.teamId },
    ts: new Date().toISOString(),
  })
  assert.equal(frame.success, true, 'an unparseable frame would be dropped before any handler saw it')
  const source = readFileSync(
    fileURLToPath(new URL('../src/facades/agents/realtime.ts', import.meta.url)),
    'utf8',
  )
  assert.match(source, /message\.event === 'integration\.product\.updated'[\s\S]{0,200}invalidateAfterProductUpdate\(/)
})

test('the shell\'s event stream carries the same frame to the same handler', () => {
  const teamId = viewer.teamId
  const envelope = JSON.stringify({
    data: { productSlug: 'deep-crm', teamId }, event: INTEGRATION_PRODUCT_UPDATED_EVENT,
    ts: new Date().toISOString(), type: 'event',
  })
  assert.deepEqual(productUpdateFromFrame({ data: envelope, event: INTEGRATION_PRODUCT_UPDATED_EVENT, id: '7' }),
    { productSlug: 'deep-crm', teamId })
  assert.equal(productUpdateFromFrame({ data: envelope, event: 'integration.run.updated', id: '8' }), null)
  const originalError = console.error
  console.error = () => undefined
  try {
    assert.equal(productUpdateFromFrame({ data: '{not json', event: INTEGRATION_PRODUCT_UPDATED_EVENT, id: '9' }), null)
    assert.equal(productUpdateFromFrame({
      data: JSON.stringify({ data: { productSlug: 'deep-crm', teamId, tools: ['crm_unmerge'] } }),
      event: INTEGRATION_PRODUCT_UPDATED_EVENT, id: '10',
    }), null, 'a frame with content is refused, not trusted')
  } finally {
    console.error = originalError
  }
  // A zero-argument `use…Events` hook, mounted once in the shell.
  assert.equal(useDeepCrmProductEvents.length, 0)
  const shell = readFileSync(fileURLToPath(new URL('../src/layouts/AdminShellLayout.tsx', import.meta.url)), 'utf8')
  assert.match(shell, /^\s*useDeepCrmProductEvents\(\);$/m)
})
