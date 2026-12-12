import assert from 'node:assert/strict'

import { withSweepLock } from '@nessie/db'
import { McpTimeoutError, type McpToolDescriptor } from '@nessie/mcp-client'
import { createPgPool, UOA_SUBJECT_FORBIDDEN_CODE, UoaDelegatedIdentityError } from '@nessie/runtime'
import { DeepCrmSyncStateSchema, type DeepCrmGuideText } from '@nessie/schemas'

import {
  DEEP_CRM_TOOLS_SWEEP_LOCK,
  runDeepCrmToolsSweep,
  type DeepCrmSweepNotifier,
  type DeepCrmSweepTeamOutcome,
} from '../../src/control/deepcrm-tools-sweep.js'
import type { DeepCrmProbe } from '../../src/control/deepcrm-tools-probe.js'
import { recordingIdentity } from '../../src/run/deepcrm.test-support.js'
import { MCP_URL, RECORDS, seedDeepCrmTeam, tool, TOOLS, type DeepCrmSeed } from './deepcrm-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * Wave 2B verification case 31 (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md
 * → "When Nessie picks up a change"): the six-hourly sweep re-reads DeepCRM's
 * list as the team's sync identity, touches only timestamps when the build
 * etag held, re-projects when it moved, keeps the projection when DeepCRM is
 * unreachable, and stops loudly — once per revision — when UOA no longer
 * verifies the sync identity. One replica per tick.
 */

const HOUR = 60 * 60 * 1000
const SEEDED_AT = new Date('2026-09-29T00:00:00.000Z')
const later = (hours: number) => new Date(SEEDED_AT.getTime() + hours * HOUR)

const stateOf = async (seed: DeepCrmSeed) => DeepCrmSyncStateSchema.parse((await seed.prisma.productTeamEnablement
  .findUniqueOrThrow({
    where: { organizationId_teamId_productSlug: {
      organizationId: seed.organizationId, teamId: seed.teamId, productSlug: 'deep-crm',
    } },
  })).metadata).sync

const ours = (seed: DeepCrmSeed, teams: DeepCrmSweepTeamOutcome[]) =>
  teams.find((outcome) => outcome.teamId === seed.teamId)

/** What people would hear, as the notifier seam receives it. */
type Notice =
  | { kind: 'tools'; teamId: string; toolsNeedingGrant: string[] }
  | { kind: 'reauth'; teamId: string; healthRevision: number }
  | { kind: 'health'; teamId: string }
const notices: Notice[] = []
const recordingNotifier: DeepCrmSweepNotifier = {
  toolsSynced: async (event) => {
    notices.push({ kind: 'tools', teamId: event.teamId, toolsNeedingGrant: [...event.toolsNeedingGrant].sort() })
  },
  needsReauthorization: async (event) => {
    notices.push({ kind: 'reauth', teamId: event.teamId, healthRevision: event.healthRevision })
  },
  healthChanged: async (event) => { notices.push({ kind: 'health', teamId: event.teamId }) },
}
const noticesFor = (seed: DeepCrmSeed) => notices.filter((notice) => notice.teamId === seed.teamId)

/** The frames the default notifier publishes, as the worker's transport would receive them. */
const frames: Array<{ scopes: unknown; event: string; data: unknown }> = []
const recordingRealtime = {
  publishWs: async (scopes: unknown, input: { event: string; data: unknown }) => {
    frames.push({ scopes, event: input.event, data: input.data })
  },
}

const sweep = async (
  seed: DeepCrmSeed,
  input: { at: Date; probe: DeepCrmProbe; refuse?: Error; defaultNotifier?: boolean },
) => {
  const pool = createPgPool(process.env.DATABASE_URL!, { max: 2 })
  try {
    const signer = recordingIdentity(input.refuse ? { refuse: input.refuse } : {})
    const result = await runDeepCrmToolsSweep({
      prisma: seed.prisma, pool, connection: { identity: signer.identity, mcpUrl: MCP_URL },
      humanAuthorityAdmission: seed.authority.admission,
      probe: input.probe, now: () => input.at,
      ...(input.defaultNotifier ? { realtime: recordingRealtime } : { notify: recordingNotifier }),
    })
    return { result, signer, outcome: result.ran ? ours(seed, result.teams) : undefined }
  } finally {
    await pool.end()
  }
}

type Answer = { descriptors: McpToolDescriptor[]; etag: string; guides: DeepCrmGuideText[] }

const probeAnswering = (answer: Answer | Error) => {
  const calls: Array<{ knownEtag: string | null }> = []
  const probe: DeepCrmProbe = async (input) => {
    calls.push({ knownEtag: input.knownEtag })
    if (answer instanceof Error) throw answer
    return input.knownEtag === answer.etag
      ? { unchanged: true, toolListEtag: answer.etag }
      : { unchanged: false, toolListEtag: answer.etag, descriptors: answer.descriptors, guides: answer.guides }
  }
  return { calls, probe }
}

runDatabaseTest('an unchanged etag moves the timestamps and nothing else; a team inside its interval is not read', async () => {
  const seed = await seedDeepCrmTeam({ now: SEEDED_AT })
  try {
    const before = await seed.prisma.toolRegistryEntry.findMany({ where: { mcpInstanceId: seed.instanceId } })
    const inside = probeAnswering({ descriptors: TOOLS, etag: 'build-1', guides: [] })
    assert.equal((await sweep(seed, { at: later(1), probe: inside.probe })).outcome, undefined)

    const unchanged = probeAnswering({ descriptors: TOOLS, etag: 'build-1', guides: [] })
    const { outcome, signer } = await sweep(seed, { at: later(7), probe: unchanged.probe })
    assert.deepEqual(outcome, { teamId: seed.teamId, outcome: 'unchanged' })
    assert.deepEqual(unchanged.calls, [{ knownEtag: 'build-1' }])
    const listed = signer.calls.find((call) => call.kind === 'list')?.call
    assert.equal(listed?.actor, 'human', 'the sweep signs as the sync identity, a person with no agent')
    assert.deepEqual(listed?.identity, seed.authority.identity(seed.adminId),
      'the exact original setup proof survives through provider signing')
    const state = await stateOf(seed)
    assert.equal(state.lastAttemptAt, later(7).toISOString())
    assert.equal(state.lastSyncedAt, later(7).toISOString())
    assert.equal(state.healthRevision, 0)
    const after = await seed.prisma.toolRegistryEntry.findMany({ where: { mcpInstanceId: seed.instanceId } })
    assert.deepEqual(after.map((row) => row.updatedAt), before.map((row) => row.updatedAt))
  } finally {
    await seed.cleanup()
  }
})

runDatabaseTest('a moved etag re-projects and names the explicit tools that wait for an owner, once per etag', async () => {
  const seed = await seedDeepCrmTeam({ now: SEEDED_AT })
  try {
    const next = [...TOOLS, tool('crm_unmerge', RECORDS, 'explicit'), tool('crm_record_history', RECORDS, 'standard')]
    const guides = [{ id: 'filtering', title: 'Filtering grammar', text: 'Use mcp_crm_records_query.', etag: null }]
    const moved = probeAnswering({ descriptors: next, etag: 'build-2', guides })
    const { outcome } = await sweep(seed, { at: later(7), probe: moved.probe })
    assert.equal(outcome?.outcome, 'synced')
    assert.ok(outcome?.outcome === 'synced')
    assert.deepEqual(outcome.result.added.sort(), ['crm_record_history', 'crm_unmerge'])
    assert.equal(outcome.toolsChangedKey, `deep-crm-tools-changed:${seed.teamId}:build-2`)
    const state = await stateOf(seed)
    assert.equal(state.toolListEtag, 'build-2')
    assert.deepEqual(state.guides.map((guide) => guide.id), ['filtering'])
    assert.equal(await seed.prisma.toolRegistryEntry.count({ where: { mcpInstanceId: seed.instanceId } }), 7)
    const audit = await seed.prisma.auditLog.findFirst({
      where: { organizationId: seed.organizationId, action: 'integration.deepcrm.tools_synced' },
    })
    assert.equal(audit?.actorType, 'system')

    const again = probeAnswering({ descriptors: next, etag: 'build-2', guides })
    assert.deepEqual((await sweep(seed, { at: later(14), probe: again.probe })).outcome,
      { teamId: seed.teamId, outcome: 'unchanged' })
    assert.deepEqual(noticesFor(seed), [
      { kind: 'tools', teamId: seed.teamId, toolsNeedingGrant: ['crm_unmerge'] },
    ], 'one notice for the etag transition, none for the unchanged tick')
  } finally {
    await seed.cleanup()
  }
})

runDatabaseTest('DeepCRM unreachable keeps the projection and alerts nobody', async () => {
  const seed = await seedDeepCrmTeam({ now: SEEDED_AT })
  try {
    const down = probeAnswering(new McpTimeoutError('tools/list timed out', 20_000))
    const { outcome } = await sweep(seed, { at: later(7), probe: down.probe })
    assert.deepEqual(outcome, { teamId: seed.teamId, outcome: 'unavailable', reason: 'deepcrm_unreachable' })
    const state = await stateOf(seed)
    assert.equal(state.health, 'unavailable')
    assert.equal(state.healthReason, 'deepcrm_unreachable')
    assert.equal(state.toolListEtag, 'build-1')
    assert.equal(state.lastSyncedAt, SEEDED_AT.toISOString())
    assert.equal(await seed.prisma.toolRegistryEntry.count({ where: { mcpInstanceId: seed.instanceId } }), 5)
    assert.deepEqual(noticesFor(seed), [{ kind: 'health', teamId: seed.teamId }],
      'an unreachable DeepCRM alerts nobody; the app page redraws')
    const malformed = probeAnswering({ descriptors: [], etag: 'build-9', guides: [] })
    assert.deepEqual((await sweep(seed, { at: later(14), probe: malformed.probe })).outcome,
      { teamId: seed.teamId, outcome: 'unavailable', reason: 'malformed_list' })
    assert.equal(await seed.prisma.toolRegistryEntry.count({ where: { mcpInstanceId: seed.instanceId } }), 5)
  } finally {
    await seed.cleanup()
  }
})

runDatabaseTest('UOA refusing the sync identity needs reauthorization once, and the team waits for Sync as me', async () => {
  const seed = await seedDeepCrmTeam({ now: SEEDED_AT })
  try {
    const refuse = new UoaDelegatedIdentityError('UOA_TOKEN_EXCHANGE_FAILED', 'UOA refused the subject', {
      kind: 'refused', status: 403, code: UOA_SUBJECT_FORBIDDEN_CODE,
    })
    const reads = probeAnswering({ descriptors: TOOLS, etag: 'build-1', guides: [] })
    const { outcome } = await sweep(seed, { at: later(7), probe: reads.probe, refuse })
    assert.deepEqual(outcome, {
      teamId: seed.teamId, outcome: 'needs_reauthorization', healthKey: `deep-crm-sync:${seed.teamId}:1`,
    })
    assert.equal(reads.calls.length, 0, 'nothing reached DeepCRM')
    const state = await stateOf(seed)
    assert.equal(state.health, 'needs_reauthorization')
    assert.equal(state.healthReason, 'uoa_refused')
    assert.equal(state.healthRevision, 1)
    assert.equal(await seed.prisma.toolRegistryEntry.count({ where: { mcpInstanceId: seed.instanceId } }), 5)
    assert.equal((await sweep(seed, { at: later(20), probe: reads.probe, refuse })).outcome, undefined,
      'the team is skipped until a person presses Sync as me')
    assert.deepEqual(noticesFor(seed), [
      { kind: 'reauth', teamId: seed.teamId, healthRevision: 1 },
    ], 'one notice per health revision')
  } finally {
    await seed.cleanup()
  }
})

runDatabaseTest('the worker\'s notifier rings each owner and admin once per build and per revision, and redraws open pages', async () => {
  const seed = await seedDeepCrmTeam({ now: SEEDED_AT })
  try {
    const alertsFor = () => seed.prisma.userAlert.findMany({
      where: { organizationId: seed.organizationId },
      select: { eventKey: true, kind: true, userId: true, productTeamEnablementId: true },
      orderBy: [{ eventKey: 'asc' }, { userId: 'asc' }],
    })
    const enablement = await seed.prisma.productTeamEnablement.findUniqueOrThrow({
      where: { organizationId_teamId_productSlug: {
        organizationId: seed.organizationId, teamId: seed.teamId, productSlug: 'deep-crm',
      } },
      select: { id: true },
    })
    const refreshes = () => frames.filter((frame) => (frame.data as { teamId?: string }).teamId === seed.teamId)

    const next = [...TOOLS, tool('crm_unmerge', RECORDS, 'explicit')]
    await sweep(seed, { at: later(7), probe: probeAnswering({ descriptors: next, etag: 'build-2', guides: [] }).probe,
      defaultNotifier: true })
    // The same build read again after the interval: nothing new to say.
    await sweep(seed, { at: later(14), probe: probeAnswering({ descriptors: next, etag: 'build-2', guides: [] }).probe,
      defaultNotifier: true })
    assert.deepEqual(await alertsFor(), [seed.ownerId, seed.adminId].sort().map((userId) => ({
      eventKey: `deep-crm-tools-changed:${seed.teamId}:build-2`,
      kind: 'deep_crm_tools_changed', userId, productTeamEnablementId: enablement.id,
    })), 'one row for each owner/admin and build')
    assert.deepEqual(refreshes(), [{
      scopes: [{ kind: 'team', organizationId: seed.organizationId, teamId: seed.teamId }],
      event: 'integration.product.updated',
      data: { productSlug: 'deep-crm', teamId: seed.teamId },
    }], 'the re-projection redraws open pages; the unchanged tick does not')

    const refuse = new UoaDelegatedIdentityError('UOA_TOKEN_EXCHANGE_FAILED', 'UOA refused the subject', {
      kind: 'refused', status: 403, code: UOA_SUBJECT_FORBIDDEN_CODE,
    })
    await sweep(seed, { at: later(21), probe: probeAnswering({ descriptors: next, etag: 'build-2', guides: [] }).probe,
      refuse, defaultNotifier: true })
    const alerts = await alertsFor()
    assert.deepEqual(alerts.map((alert) => [alert.kind, alert.eventKey, alert.userId]), [
      ...[seed.ownerId, seed.adminId].sort().map((userId) => ['deep_crm_sync_health', `deep-crm-sync:${seed.teamId}:1`, userId]),
      ...[seed.ownerId, seed.adminId].sort().map((userId) => [
        'deep_crm_tools_changed', `deep-crm-tools-changed:${seed.teamId}:build-2`, userId,
      ]),
    ])
    assert.equal(refreshes().length, 2)
  } finally {
    await seed.cleanup()
  }
})

runDatabaseTest('a second replica skips the tick while one holds the sweep lock', async () => {
  const seed = await seedDeepCrmTeam({ now: SEEDED_AT })
  const peer = createPgPool(process.env.DATABASE_URL!, { max: 2 })
  try {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => { release = resolve })
    let entered: () => void = () => undefined
    const holding = new Promise<void>((resolve) => { entered = resolve })
    const holder = withSweepLock(peer, DEEP_CRM_TOOLS_SWEEP_LOCK, async () => {
      entered()
      await held
    })
    await holding
    const skipped = await sweep(seed, { at: later(7), probe: probeAnswering({ descriptors: TOOLS, etag: 'build-1',
      guides: [] }).probe })
    assert.deepEqual(skipped.result, { ran: false, reason: 'locked_elsewhere' })
    release()
    await holder
  } finally {
    await peer.end()
    await seed.cleanup()
  }
})

runDatabaseTest('a Nessie without a DeepCRM caller does not sweep', async () => {
  const seed = await seedDeepCrmTeam({ now: SEEDED_AT })
  const pool = createPgPool(process.env.DATABASE_URL!, { max: 1 })
  try {
    assert.deepEqual(await runDeepCrmToolsSweep({
      prisma: seed.prisma, pool, connection: { identity: null, mcpUrl: MCP_URL },
    }), { ran: false, reason: 'not_configured' })
  } finally {
    await pool.end()
    await seed.cleanup()
  }
})


runDatabaseTest('saved sync refuses missing originals, demotion and revoked originals despite a healthy later login', async () => {
  for (const failure of ['legacy', 'demoted', 'revoked'] as const) {
    const seed = await seedDeepCrmTeam({ now: SEEDED_AT })
    try {
      const before = await stateOf(seed)
      if (failure === 'legacy') {
        const row = await seed.prisma.productTeamEnablement.findUniqueOrThrow({ where: {
          organizationId_teamId_productSlug: { organizationId: seed.organizationId,
            teamId: seed.teamId, productSlug: 'deep-crm' },
        } })
        const state = DeepCrmSyncStateSchema.parse(row.metadata)
        delete state.sync.identity.authorizerOrigin
        await seed.prisma.productTeamEnablement.update({ where: { id: row.id }, data: { metadata: state } })
      } else if (failure === 'demoted') seed.authority.setRole(seed.adminId, 'member')
      else {
        const original = seed.authority.identity(seed.adminId)
        await seed.prisma.uoaAssuranceCredential.update({ where: { id: original.assuranceCredentialId },
          data: { revokedAt: new Date() } })
        await seed.authority.issueSuccessor(seed.adminId, original.tokenVersion + 1)
      }
      const probe = probeAnswering({ descriptors: TOOLS, etag: 'unapproved-new-build', guides: [] })
      const result = await sweep(seed, { at: later(7), probe: probe.probe })
      assert.equal(result.outcome?.outcome, 'needs_reauthorization', failure)
      assert.equal(probe.calls.length, 0, 'no provider request may borrow a later source')
      assert.equal((await stateOf(seed)).toolListEtag, before.toolListEtag)
      assert.equal(await seed.prisma.organizationMember.count({ where: { organizationId: seed.organizationId } }), 0)
      assert.equal(await seed.prisma.teamMember.count({ where: { teamId: seed.teamId } }), 0)
    } finally { await seed.cleanup() }
  }
})

runDatabaseTest('saved sync authority outage leaves its original retryable without changing the tool projection', async () => {
  const seed = await seedDeepCrmTeam({ now: SEEDED_AT })
  try {
    const before = await stateOf(seed)
    seed.authority.setUnavailable(true)
    const probe = probeAnswering({ descriptors: TOOLS, etag: 'new-build', guides: [] })
    assert.equal((await sweep(seed, { at: later(7), probe: probe.probe })).outcome?.outcome, 'unavailable')
    assert.equal(probe.calls.length, 0)
    assert.deepEqual((await stateOf(seed)).identity, before.identity)
    assert.equal((await stateOf(seed)).toolListEtag, before.toolListEtag)
    seed.authority.setUnavailable(false)
    assert.equal((await sweep(seed, { at: later(14), probe: probe.probe })).outcome?.outcome, 'synced')
  } finally { await seed.cleanup() }
})
