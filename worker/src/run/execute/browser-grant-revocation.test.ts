import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  BROWSER_ACT_TOOL_ID,
  BROWSER_CONTROL_TOOL_ID,
  BROWSER_OBSERVE_TOOL_ID,
  BROWSER_OPEN_TOOL_ID,
  KELPIE_TOOL_IDS,
} from '@nessie/runtime'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { authorizeToolExecution } from './tool-authorization.js'
import { createProductAccessRefresh } from './product-access-context.js'
import { buildProductAccess } from './product-awareness.js'
import type { RunContext } from './types.js'

/**
 * The Access tab's Browser switch promises that a revoke refuses every
 * browser verb at its next call. Run setup reads the agent's policy once, so
 * a run already going must read the grant again before each browser call.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '44444444-4444-4444-8444-444444444444'
const AGENT = '55555555-5555-4555-8555-555555555555'

const actor = (): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: '99999999-9999-4999-8999-999999999999', roles: ['member'] },
  tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
  actionContext: { requestId: 'browser-grant-revocation' },
})

const context = (): RunContext => ({
  agent: { agentKind: 'shared', id: AGENT, parentAgentId: null, systemSlug: null },
  channel: { id: '22222222-2222-4222-8222-222222222222', organizationId: ORG },
  consumedSources: createConsumedSourceSink(),
  run: { id: '66666666-6666-4666-8666-666666666666', threadId: '88888888-8888-4888-8888-888888888888' },
  task: { id: '77777777-7777-4777-8777-777777777777' },
}) as unknown as RunContext

/** The agent row as it stands now; nothing past the gates needs more. */
const prismaWith = (currentPolicy: Record<string, boolean> | null) => ({
  agent: { findUnique: async () => ({ toolPolicy: currentPolicy }) },
  policyRule: { findMany: async () => [] },
}) as unknown as PrismaClient

const authorize = (toolName: string, currentPolicy: Record<string, boolean> | null, audited: string[] = []) =>
  authorizeToolExecution(prismaWith(currentPolicy), actor(), context(), toolName, {}, 'call-1', {
    agentKind: 'shared',
    allowedToolIds: new Set([toolName]),
    consumeApprovalProof: false,
    maySuspendForApproval: false,
    liveRequester: true,
    parentAgentId: null,
    resolvedBuiltinToolIds: new Set([toolName]),
    // What run setup read when the run started: the Browser switch was on.
    toolPolicy: { [BROWSER_OPEN_TOOL_ID]: true },
  }, {
    deepWaterHandoffGuard: { suppressBuiltin: async () => false } as never,
    emitAudit: async (_actor, input) => { audited.push(String(input.reason)) },
  })

test('successive inference projections observe browser revocation and regrant on the same catalogue', async () => {
  let policy: Record<string, boolean> = { [BROWSER_OPEN_TOOL_ID]: true }
  let reads = 0
  const prisma = { agent: { findUnique: async () => {
    reads += 1; return { toolPolicy: policy }
  } } } as unknown as PrismaClient
  const catalog = { hasOperation: (name: string) => name === BROWSER_OPEN_TOOL_ID }
  const refresh = createProductAccessRefresh(prisma, context(), actor(), {
    allowedToolIds: new Set([BROWSER_OPEN_TOOL_ID]), identityToolIds: new Set(),
    projectDelegatedToolIds: new Set(), projectOperatorToolIds: new Set(), liveRequester: true,
  })
  assert.match(buildProductAccess(await refresh({ catalog })), /browsers=partial/)
  policy = {}
  assert.match(buildProductAccess(await refresh({ catalog })), /browsers=no/)
  policy = { [BROWSER_OPEN_TOOL_ID]: true }
  assert.match(buildProductAccess(await refresh({ catalog })), /browsers=partial/)
  assert.match(buildProductAccess(await refresh({ catalog: { hasOperation: () => false } })), /browsers=no/)
  assert.equal(reads, 3, 'narrow helpers do not probe unrelated grants')
  assert.equal(catalog.hasOperation(BROWSER_OPEN_TOOL_ID), true, 'revocation does not mutate the run snapshot')
})

test('a Browser switch turned off mid-run refuses the running agent’s next browser call', async () => {
  for (const toolName of [
    BROWSER_OPEN_TOOL_ID, BROWSER_OBSERVE_TOOL_ID, BROWSER_ACT_TOOL_ID, BROWSER_CONTROL_TOOL_ID,
  ]) {
    const audited: string[] = []
    const decision = await authorize(toolName, {}, audited)
    assert.equal(decision.decision, 'deny', toolName)
    const output = decision.decision === 'deny' ? JSON.parse(decision.result.output) as { reason: string } : null
    assert.equal(output?.reason, 'browser_grant_revoked', toolName)
    assert.deepEqual(audited, ['browser_grant_revoked'], toolName)
  }
})

test('a Browser switch still on lets the browser call through', async () => {
  const decision = await authorize(BROWSER_OBSERVE_TOOL_ID, { [BROWSER_OPEN_TOOL_ID]: true })
  assert.equal(decision.decision, 'allow')
})

test('Kelpie defaults to available on a live request and explicit revocation blocks the next call', async () => {
  for (const toolName of KELPIE_TOOL_IDS) {
    assert.equal((await authorize(toolName, {})).decision, 'allow', toolName)
    assert.equal((await authorize(toolName, { [BROWSER_OPEN_TOOL_ID]: false })).decision, 'allow', toolName)
    const revoked = await authorize(toolName, { [toolName]: false })
    assert.equal(revoked.decision, 'deny', toolName)
    if (revoked.decision === 'deny') {
      assert.equal(JSON.parse(revoked.result.output).reason, 'browser_grant_revoked', toolName)
    }
  }
})
