import { setTimeout as delay } from 'node:timers/promises'
import { loadOrchestrationContext, resolveDecisionViewer } from '../src/run/orchestrate-context.js'
import { startHumanAuthorityMonitor } from '../src/run/human-authority-monitor.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, captureActorAuthorityReference, parseProjectId } from '@nessie/schemas'
import { consumeActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { createWorkerHumanAuthority, HumanAuthorityDeferredError, assertHumanRunScope } from '../src/run/human-authority.js'

const id = '00000000-0000-4000-8000-000000000001'
const original = () => AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'queued-original',
    uoaIdentity: { subject: 'person', organizationId: 'org', teamId: 'team', tokenVersion: 3,
      assuranceCredentialId: id } } })
const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000),
  entitlements: { kind: 'uoa' as const, organizationId: id, organizationRole: 'member',
    teamIds: [id], teamRoles: { team: 'member' }, userId: id } }

test('queued policy and mention decisions recover the original UOA reader before filtering history', async () => {
  const prisma = {
    channel: { findFirst: async () => ({ systemChannelType: 'client_channel', teamId: id, projectId: null }) },
    message: { findMany: async ({ include }: { include?: unknown }) => include
      ? [{ id: 'earlier', content: 'Jasně, včera.', role: 'user', userId: id, basisScopes: [],
        disclosureSources: [{ sourceAuthorUserId: id, sourceChannelId: id }] }] : [] },
    attachment: { findMany: async () => [] },
  } as unknown as PrismaClient
  for (const policy of [true, false]) {
    let prepared = 0
    const admission = Object.assign(async () => allowed, {
      prepare: async (scope: { uoaIdentity?: unknown }) => {
        prepared++
        assert.deepEqual(scope.uoaIdentity, original().actionContext.uoaIdentity)
        return { decision: allowed, receipt: {} as HumanAuthorityReceipt }
      }, consume: async () => allowed,
    }) as HumanAuthorityAdmission
    const payload = JSON.parse(JSON.stringify({ actorContext: original(), role: 'user', channelId: id,
      threadId: id, messageId: 'new', content: 'A co teď?', channelAgents: [],
      agentMentions: policy ? [] : [id] })) as Parameters<typeof loadOrchestrationContext>[1]
    const read = () => loadOrchestrationContext({ prisma, humanAuthorityAdmission: admission }, payload,
      { organizationId: id, visibility: 'public' }, undefined, policy)
    const view = await read()
    assert.deepEqual(view.recentMessages.map(m => m.content), ['Jasně, včera.'])
    if (policy) assert.deepEqual(view.disclosureSources, [{ sourceAuthorUserId: id, sourceChannelId: id }])
    await read()
    assert.equal(prepared, 1, 'an already verified reader keeps its admission within the attempt')
  }
})

test('a denied decision reader defers the job instead of silently judging empty history', async () => {
  const prisma = { channel: { findFirst: async () => ({
    systemChannelType: 'client_channel', teamId: id, projectId: null,
  }) } } as unknown as PrismaClient
  for (const status of ['denied', 'unavailable'] as const) {
    const decision = status === 'denied' ? { status, interactionRequired: true } : { status }
    const admission = Object.assign(async () => decision,
      { prepare: async () => ({ decision }), consume: async () => decision }) as HumanAuthorityAdmission
    await assert.rejects(resolveDecisionViewer({ prisma, humanAuthorityAdmission: admission },
      original(), { id, organizationId: id }, []), (error: unknown) =>
      error instanceof HumanAuthorityDeferredError && error.authorityStatus === status)
  }
})

test('a queued reader cannot borrow another team, omit UOA proof or lose custody during the read', async () => {
  const other = '00000000-0000-4000-8000-000000000002'
  let prepares = 0
  const denied = { status: 'denied' as const, interactionRequired: true }
  const admission = Object.assign(async () => allowed, {
    prepare: async (scope: { uoaIdentity?: unknown }) => {
      prepares++
      return scope.uoaIdentity
        ? { decision: allowed, receipt: {} as HumanAuthorityReceipt }
        : { decision: denied }
    }, consume: async () => denied,
  }) as HumanAuthorityAdmission
  const read = (actor: ReturnType<typeof original>, teamId: string | null, organizationId = id) => {
    const prisma = { channel: { findFirst: async () => ({
      systemChannelType: 'client_channel', teamId, projectId: null,
    }) } } as unknown as PrismaClient
    return resolveDecisionViewer({ prisma, humanAuthorityAdmission: admission }, actor, { id, organizationId }, [])
  }
  await assert.rejects(read(original(), other), HumanAuthorityDeferredError)
  await assert.rejects(read(original(), id, other), HumanAuthorityDeferredError)
  await assert.rejects(read(original(), null), HumanAuthorityDeferredError)
  assert.equal(prepares, 0, 'scope mismatches never reach admission')
  const legacy = original()
  delete legacy.actionContext.uoaIdentity
  await assert.rejects(read(legacy, id), HumanAuthorityDeferredError)
  await assert.rejects(read(original(), id), HumanAuthorityDeferredError)
  assert.equal(prepares, 2)
})

test('every worker boundary prepares only its original captured proof and carries live roles', async () => {
  const actor = original()
  actor.tenant.projectId = parseProjectId(id)
  let calls = 0
  const admission = Object.assign(async () => allowed, {
    prepare: async (scope: { uoaIdentity?: unknown }) => {
      calls += 1
      assert.deepEqual(scope.uoaIdentity, original().actionContext.uoaIdentity)
      return { decision: allowed, receipt: {} as HumanAuthorityReceipt }
    }, consume: async () => allowed,
  }) as HumanAuthorityAdmission
  const assertAuthority = createWorkerHumanAuthority({ prisma: {} as PrismaClient,
    humanAuthorityAdmission: admission }, actor)
  await assertAuthority()
  const physicalProject = parseProjectId('00000000-0000-4000-8000-000000000002')
  actor.tenant = { ...actor.tenant, projectId: physicalProject }
  actor.actionContext.uoaIdentity = { ...actor.actionContext.uoaIdentity!, assuranceCredentialId: 'new-login' }
  await assertAuthority()
  assert.equal(actor.tenant.projectId, physicalProject, 'proof refresh retains the physical run project')
  actor.tenant = { ...actor.tenant, projectId: undefined }
  await assertAuthority()
  assert.equal(actor.tenant.projectId, undefined, 'a project-free run stays project-free after refresh')
  assert.equal(calls, 3)
  assert.equal(actor.actionContext.uoaIdentity?.assuranceCredentialId, id)
  assert.deepEqual(actor.actor.roles, ['member'])
  assert.equal((await consumeActorHumanAuthority({} as PrismaClient, actor)).status, 'allowed')
})

test('denial and dependency outage defer the same queued work without consuming its retry budget', async () => {
  for (const status of ['denied', 'unavailable'] as const) {
    const decision = status === 'denied' ? { status, interactionRequired: true } : { status }
    const admission = Object.assign(async () => decision,
      { prepare: async () => ({ decision }), consume: async () => decision }) as HumanAuthorityAdmission
    const actor = original()
    const serialized = JSON.stringify(actor)
    const check = createWorkerHumanAuthority({ prisma: {} as PrismaClient,
      humanAuthorityAdmission: admission }, actor)
    await assert.rejects(check, (error: unknown) => {
      assert.ok(error instanceof HumanAuthorityDeferredError)
      assert.equal(error.authorityStatus, status)
      return true
    })
    assert.equal(JSON.stringify(actor), serialized)
  }
})

test('absence of a human proof never manufactures machine authority', async () => {
  const actor = original()
  actor.actor = { actorType: 'agent', actorId: id }
  delete actor.actionContext.uoaIdentity
  await assert.rejects(createWorkerHumanAuthority({ prisma: {} as PrismaClient }, actor),
    HumanAuthorityDeferredError)
})


test('quiet inference rechecks its original authority and aborts without overlapping checks', async () => {
  let concurrent = 0
  let calls = 0
  const denied = new HumanAuthorityDeferredError('denied')
  const monitor = startHumanAuthorityMonitor(async () => {
    assert.equal(concurrent++, 0)
    await delay(2)
    concurrent -= 1
    if (++calls === 2) throw denied
  }, 1)
  try {
    await Promise.race([new Promise<void>((resolve) =>
      // The bound only stops a broken monitor hanging the run; a loaded runner can take
      // well over 100 ms for two 1 ms ticks, so a tight bound made this test flaky.
      monitor.signal.addEventListener('abort', () => resolve(), { once: true })), delay(5_000)])
    assert.equal(monitor.signal.reason, denied)
    assert.equal(calls, 2)
  } finally { monitor.dispose() }
})


test('run routing scope is checked before loading agent or conversation content', async () => {
  const actor = original()
  delete actor.actionContext.uoaIdentity
  const run = { agentId: id, authorizationOrigin: null, authorityCapturePending: false,
    triggerMessage: { role: 'user', userId: id, agentId: null },
    thread: { id, channel: { id, organizationId: id, organization: { externalOrgId: null } } } }
  const db = { run: { findUnique: async () => run }, channel: { findFirst: async () =>
    ({ projectId: null, systemChannelType: 'client_channel', teamId: id }) } } as unknown as PrismaClient
  await assertHumanRunScope(db, id, actor)
  const other = '00000000-0000-4000-8000-000000000002'
  await assert.rejects(assertHumanRunScope(db, id, {
    ...actor, actor: { ...actor.actor, actorId: other },
  }), HumanAuthorityDeferredError)
  for (const changed of [
    { ...actor, tenant: { ...actor.tenant, organizationId: other } },
    { ...actor, tenant: { ...actor.tenant, teamId: other } },
    { ...actor, actionContext: { ...actor.actionContext, channelId: other } },
    { ...actor, actionContext: { ...actor.actionContext, agentId: other } },
  ]) await assert.rejects(assertHumanRunScope(db, id, changed), HumanAuthorityDeferredError)
})

test('reminder machine admission refuses service-only provenance even when historical metadata marks the reminder as fired', async () => {
  const actor = () => AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'reminder-original',
      purpose: 'agent.reminder', threadId: id, machinePurpose: 'agent.reminder', machineSourceId: id } })
  let source: unknown = null
  const prisma = {
    agentReminder: { findFirst: async () => ({ id, authorizationOrigin: source }) },
  } as unknown as PrismaClient
  for (const denied of [null, { kind: 'human', origin: { userId: id, organizationId: id, teamId: id } }]) {
    source = denied
    await assert.rejects(createWorkerHumanAuthority({ prisma }, actor())(), HumanAuthorityDeferredError)
  }
  source = { kind: 'machine', purpose: 'agent.reminder' }
  await assert.rejects(createWorkerHumanAuthority({ prisma }, actor())(), HumanAuthorityDeferredError)
  const legacy = actor()
  delete legacy.actionContext.machinePurpose
  delete legacy.actionContext.machineSourceId
  await assert.rejects(createWorkerHumanAuthority({ prisma }, legacy)(), HumanAuthorityDeferredError)
})

test('bound run admission rejects uncaptured legacy work and later sign-in replacement', async () => {
  const actor = original()
  const run = { agentId: id, authorizationOrigin: null as unknown, authorityCapturePending: false,
    thread: { id, channel: { id, organizationId: id, organization: { externalOrgId: 'external-org' } } } }
  const db = { run: { findUnique: async () => run }, channel: { findFirst: async () =>
    ({ projectId: null, systemChannelType: 'client_channel', teamId: id }) } } as unknown as PrismaClient
  await assert.rejects(assertHumanRunScope(db, id, actor), HumanAuthorityDeferredError)
  run.authorizationOrigin = captureActorAuthorityReference(actor)
  await assertHumanRunScope(db, id, actor)
  const replaced = structuredClone(actor)
  replaced.actionContext.uoaIdentity!.assuranceCredentialId = 'later-login'
  await assert.rejects(assertHumanRunScope(db, id, replaced), HumanAuthorityDeferredError)
  run.authorityCapturePending = true
  await assert.rejects(assertHumanRunScope(db, id, actor), HumanAuthorityDeferredError)
})
