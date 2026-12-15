import { prepareSavedActorAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { captureWorkerFault, captureWorkerRemoteFault } from '../instrument.js'
import type { PrismaClient } from '@prisma/client'
import { withSweepLock, writeAuditEntry, type SweepLockPool } from '@nessie/db'
import {
  announceDeepCrmNeedsReauthorization,
  announceDeepCrmToolsSynced,
  deepCrmSyncHealthAlertKey,
  deepCrmToolsChangedAlertKey,
  deepCrmToolsNeedingGrant,
  DeepCrmProjectionError,
  projectDeepCrmTeamTools,
  publishDeepCrmProductUpdated,
  recordDeepCrmSyncAttempt,
  type DeepCrmAnnounceDeps,
  type DeepCrmProjectionResult,
  type DeepCrmRealtime,
} from '@nessie/mcp-manage'
import {
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmSyncStateSchema,
  type DeepCrmSyncHealth,
  type DeepCrmSyncState,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import {
  classifyDeepCrmCallFailure,
  deepCrmCallTransport,
  type DeepCrmConnection,
} from '../run/deepcrm-transport.js'
import { probeDeepCrmTools, type DeepCrmProbe, type DeepCrmProbeResult } from './deepcrm-tools-probe.js'

/**
 * `deep-crm-tools-sweep` (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md
 * → "When Nessie picks up a change"). Every team on DeepCRM keeps its agent
 * tools as DeepCRM lists them, re-read as the team's sync identity — the
 * person who set the team up or last pressed Sync as me — without anyone
 * present, and stopping loudly, never silently, when that person can no
 * longer be signed as.
 *
 * The `registry-sync-sweep` shape: one replica per tick under `withSweepLock`,
 * self-gated on each team's `metadata.sync.lastAttemptAt` so a restart or a
 * frequent tick never re-reads a team inside its interval, at most fifty
 * teams per tick, each in its own short transaction. DeepCRM's list etag is
 * its server build, so an unchanged list moves two timestamps and nothing
 * else. A person's health transition is classified once, persisted with its
 * reason and revision, and a team whose sync identity stopped verifying is
 * skipped until a person presses Sync as me (capability-health-alerts.md).
 * The reading, the attempt record and the announcements are the ones the
 * API's Refresh and Sync as me use (`@nessie/mcp-manage`).
 */

export const DEEP_CRM_TOOLS_SWEEP_LOCK = 'deep-crm-tools-sweep'
export const DEEP_CRM_TOOLS_SWEEP_BATCH = 50

const DEFAULT_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000
const DEFAULT_TICK_MS = 30 * 60 * 1000

const positive = (value: unknown): number | null => {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

/** Resolved per call so an operator tunes the cadence through the environment and a test through the option. */
export const resolveDeepCrmSyncIntervalMs = (override?: number): number =>
  positive(override) ?? positive(process.env.NESSIE_DEEPCRM_TOOLS_SYNC_INTERVAL_MS) ?? DEFAULT_SYNC_INTERVAL_MS

/**
 * Where the sweep's outcomes that people must hear about go, after commit:
 * the content-free realtime refetch of an open Access tab or app page, and the
 * owners' alerts — once per etag, once per health revision.
 */
export type DeepCrmSweepNotifier = {
  /** Every re-projection; `toolsNeedingGrant` rings the owners once for this build. */
  toolsSynced: (event: {
    organizationId: string
    teamId: string
    toolListEtag: string | null
    result: DeepCrmProjectionResult
    toolsNeedingGrant: string[]
    now: Date
  }) => Promise<void>
  /** The sync identity stopped verifying: once per `healthRevision`. */
  needsReauthorization: (event: { organizationId: string; teamId: string; healthRevision: number }) => Promise<void>
  /** Any other health transition (DeepCRM became unreachable, or answered again). */
  healthChanged: (event: { organizationId: string; teamId: string }) => Promise<void>
}

/** The notifier the worker runs with: the shared announcements the API's sync path uses too. */
export const deepCrmSweepNotifier = (deps: DeepCrmAnnounceDeps): DeepCrmSweepNotifier => ({
  toolsSynced: async (event) => {
    await announceDeepCrmToolsSynced(deps, event)
  },
  needsReauthorization: async (event) => {
    await announceDeepCrmNeedsReauthorization(deps, event)
  },
  healthChanged: (event) => publishDeepCrmProductUpdated(deps.realtime, event),
})

export type DeepCrmSweepDeps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: HumanAuthorityAdmission
  pool: SweepLockPool
  connection: DeepCrmConnection
  /** The network read; tests inject it. */
  probe?: DeepCrmProbe
  /** The refetch lane; the default notifier publishes on it. */
  realtime?: DeepCrmRealtime | null
  notify?: DeepCrmSweepNotifier
  now?: () => Date
  intervalMs?: number
}

export type DeepCrmSweepTeamOutcome =
  | { teamId: string; outcome: 'unchanged' }
  | {
      teamId: string
      outcome: 'synced'
      result: DeepCrmProjectionResult
      /** Explicit tools were added or reclassified: the owners' once-per-etag notice. */
      toolsChangedKey: string | null
    }
  | { teamId: string; outcome: 'unavailable'; reason: string }
  | {
      teamId: string
      outcome: 'needs_reauthorization'
      /** Set on the transition only: the owners' once-per-revision notice. */
      healthKey: string | null
    }
  | { teamId: string; outcome: 'skipped'; reason: 'no_instance' | 'identity_changed' }

export type DeepCrmSweepResult =
  | { ran: false; reason: 'not_configured' | 'locked_elsewhere' }
  | { ran: true; teams: DeepCrmSweepTeamOutcome[] }

type TeamToSync = {
  organizationId: string
  teamId: string
  state: DeepCrmSyncState
}

/** Enabled DeepCRM teams whose last attempt is older than the interval and whose sync identity still stands. */
const dueTeams = async (prisma: PrismaClient, now: Date, intervalMs: number): Promise<TeamToSync[]> => {
  const rows = await prisma.productTeamEnablement.findMany({
    where: { productSlug: DEEP_CRM_PRODUCT_SLUG, enabled: true },
    select: { organizationId: true, teamId: true, metadata: true },
  })
  const attemptedAt = (team: TeamToSync) =>
    team.state.sync.lastAttemptAt ? Date.parse(team.state.sync.lastAttemptAt) : 0
  return rows.flatMap((row) => {
    const state = DeepCrmSyncStateSchema.safeParse(row.metadata)
    return state.success ? [{ organizationId: row.organizationId, teamId: row.teamId, state: state.data }] : []
  })
    .filter((team) => team.state.sync.health !== 'needs_reauthorization'
      && now.getTime() - attemptedAt(team) >= intervalMs)
    .sort((left, right) => attemptedAt(left) - attemptedAt(right))
    .slice(0, DEEP_CRM_TOOLS_SWEEP_BATCH)
}

/**
 * Record an attempt that did not re-project, through the attempt writer the
 * API's sync shares. Nothing is written when the sync identity changed
 * meanwhile — a person pressed Sync as me, and this outcome belonged to the
 * identity they replaced.
 */
const recordAttempt = (
  prisma: PrismaClient,
  team: TeamToSync,
  input: { health: DeepCrmSyncHealth; reason: string | null; synced: boolean; now: Date;
    sourceActor?: AuthorizedActionContext },
) => recordDeepCrmSyncAttempt(prisma, team, { ...input, expectIdentity: team.state.sync.identity })

const auditSync = async (
  prisma: PrismaClient,
  team: TeamToSync,
  input: { etag: string | null; result: DeepCrmProjectionResult; requestId: string },
): Promise<void> => {
  const { result } = input
  await writeAuditEntry(prisma, {
    organizationId: team.organizationId,
    teamId: team.teamId,
    actorType: 'system',
    actorId: DEEP_CRM_TOOLS_SWEEP_LOCK,
    action: 'integration.deepcrm.tools_synced',
    resourceType: 'product_team_enablement',
    resourceId: team.teamId,
    outcome: 'success',
    metadata: {
      toolListEtag: input.etag,
      toolCount: result.toolCount,
      explicitCount: result.explicitCount,
      added: result.added,
      changed: result.changed,
      removed: result.removed,
      reclassified: result.reclassified,
      regranted: result.regranted.map((entry) => ({ name: entry.name, agents: entry.agentIds.length })),
    },
    requestId: input.requestId,
  }).catch((error: unknown) => {
    captureWorkerFault(error, 'deepcrm_sweep', 'audit_write_failed')
    console.error('[worker.deep-crm-sweep] audit entry not written', team.teamId, error)
  })
}

const syncTeam = async (
  deps: DeepCrmSweepDeps & { connection: { identity: NonNullable<DeepCrmConnection['identity']>; mcpUrl: string } },
  team: TeamToSync,
  now: Date,
): Promise<DeepCrmSweepTeamOutcome> => {
  const { prisma, connection } = deps
  let notifier = deps.notify ?? deepCrmSweepNotifier({ prisma, realtime: deps.realtime ?? null })
  const notified = (what: Promise<void>) =>
    what.catch((error: unknown) => {
    captureWorkerFault(error, 'deepcrm_sweep', 'notice_publish_failed')
    console.error('[worker.deep-crm-sweep] notice not sent', team.teamId, error)
  })
  const instance = await prisma.mcpServerInstance.findFirst({
    where: { organizationId: team.organizationId, scopeType: 'team', scopeId: team.teamId,
      catalogEntry: { name: DEEP_CRM_PRODUCT_SLUG } },
    select: { id: true },
  })
  if (!instance) return { teamId: team.teamId, outcome: 'skipped', reason: 'no_instance' }
  const { identity } = team.state.sync
  const requestId = `${DEEP_CRM_TOOLS_SWEEP_LOCK}:${team.teamId}:${now.getTime()}`
  const scope = { organizationId: team.organizationId, teamId: team.teamId }
  const unavailable = async (reason: string): Promise<DeepCrmSweepTeamOutcome> => {
    const recorded = await recordAttempt(prisma, team, { health: 'unavailable', reason, synced: false, now })
    if (!recorded) return { teamId: team.teamId, outcome: 'skipped', reason: 'identity_changed' }
    // No alert: DeepCRM being down is not a person's remedy. The app page redraws.
    if (recorded.transitioned) await notified(notifier.healthChanged(scope))
    return { teamId: team.teamId, outcome: 'unavailable', reason }
  }
  const refused = async (): Promise<DeepCrmSweepTeamOutcome> => {
    const recorded = await recordAttempt(prisma, team, {
      health: 'needs_reauthorization', reason: 'uoa_refused', synced: false, now,
    })
    if (!recorded) return { teamId: team.teamId, outcome: 'skipped', reason: 'identity_changed' }
    const healthKey = recorded.transitioned ? deepCrmSyncHealthAlertKey(team.teamId, recorded.healthRevision) : null
    if (healthKey) {
      await notified(notifier.needsReauthorization({ ...scope, healthRevision: recorded.healthRevision }))
    }
    return { teamId: team.teamId, outcome: 'needs_reauthorization', healthKey }
  }

  const source = await prepareSavedActorAuthority(prisma, { ...scope, userId: identity.userId,
    origin: identity.authorizerOrigin }, deps.humanAuthorityAdmission, undefined, { fresh: true })
  if (source.decision.status === 'unavailable' || source.decision.status === 'expired') {
    return unavailable('deepcrm_unreachable')
  }
  if (source.decision.status !== 'allowed' || !source.actorContext) return refused()
  const managesTeam = (decision: Awaited<ReturnType<typeof source.consume>>): boolean => decision.status === 'allowed'
    && decision.entitlements.kind === 'uoa' && decision.entitlements.teamIds.includes(team.teamId)
    && (['owner', 'admin'].includes(decision.entitlements.organizationRole)
      || ['owner', 'admin'].includes(decision.entitlements.teamRoles[identity.teamId] ?? ''))
  if (!managesTeam(source.decision)) return refused()
  const originalIdentity = source.actorContext.actionContext.uoaIdentity
  if (!originalIdentity || typeof originalIdentity.tokenVersion !== 'number' || originalIdentity.subject !== identity.subject
    || originalIdentity.tokenVersion !== identity.tokenVersion
    || originalIdentity.organizationId !== identity.organizationId
    || originalIdentity.teamId !== identity.teamId) return refused()
  notifier = deps.notify ?? deepCrmSweepNotifier({ prisma, realtime: deps.realtime ?? null,
    sourceActor: source.actorContext })
  let probed: DeepCrmProbeResult
  try {
    const headers = await connection.identity.listCallHeaders({
      actor: 'human',
      identity: { ...originalIdentity, tokenVersion: originalIdentity.tokenVersion },
      team: { externalOrgId: identity.organizationId, externalTeamId: identity.teamId },
      audience: connection.mcpUrl,
      requestId,
    })
    probed = await (deps.probe ?? probeDeepCrmTools)({
      transport: deepCrmCallTransport({ identity: connection.identity, mcpUrl: connection.mcpUrl, headers }),
      knownEtag: team.state.sync.toolListEtag,
    })
  } catch (error) {
    // The shared reading refuses a list that would not project before any guide is read.
    if (error instanceof DeepCrmProjectionError) return unavailable('malformed_list')
    const failure = classifyDeepCrmCallFailure(error)
    if (failure.kind === 'identity') return refused()
    captureWorkerRemoteFault(error, 'deepcrm_sweep', 'tool_probe_failed')
    if (failure.kind === 'fault') {
      console.error('[worker.deep-crm-sweep] DeepCRM refused Nessie', team.teamId, failure.reason)
    }
    return unavailable(failure.kind === 'fault' ? 'deployment_fault' : 'deepcrm_unreachable')
  }

  if (probed.unchanged) {
    try {
      const recorded = await recordAttempt(prisma, team, { health: 'ok', reason: null, synced: true, now,
        sourceActor: source.actorContext })
      if (!recorded) return { teamId: team.teamId, outcome: 'skipped', reason: 'identity_changed' }
      if (recorded.transitioned) await notified(notifier.healthChanged(scope))
      return { teamId: team.teamId, outcome: 'unchanged' }
    } catch (error) {
      if (error && typeof error === 'object' && 'authorityStatus' in error) {
        if (error.authorityStatus === 'denied') return refused()
        if (error.authorityStatus === 'unavailable') return unavailable('deepcrm_unreachable')
      }
      throw error
    }
  }

  const fresh = probed
  let result: DeepCrmProjectionResult
  try {
    result = await prisma.$transaction(async tx => {
      const current = await source.consume(tx, identity.authorizerOrigin)
      if (current.status === 'unavailable' || current.status === 'expired') {
        throw Object.assign(new Error('UOA_AUTHORIZATION_UNAVAILABLE'), { authorityStatus: 'unavailable' })
      }
      if (!managesTeam(current)) throw new DeepCrmProjectionError('DEEP_CRM_SYNC_IDENTITY_WRONG_TEAM',
        'The original sync authority is no longer available.')
      return projectDeepCrmTeamTools(tx, {
      organizationId: team.organizationId,
      teamId: team.teamId,
      instanceId: instance.id,
      descriptors: fresh.descriptors,
      toolListEtag: fresh.toolListEtag,
      guides: fresh.guides,
      now,
      expectSyncIdentity: identity,
    }) }, { timeout: 60_000 })
  } catch (error) {
    if (error && typeof error === 'object' && 'authorityStatus' in error
      && error.authorityStatus === 'unavailable') return unavailable('deepcrm_unreachable')
    if (!(error instanceof DeepCrmProjectionError)) throw error
    if (error.code === 'DEEP_CRM_SYNC_IDENTITY_WRONG_TEAM') return refused()
    const malformed = error.code === 'DEEP_CRM_TOOL_LIST_MALFORMED' || error.code === 'DEEP_CRM_TOOL_NAME_TOO_LONG'
    if (!malformed) console.error('[worker.deep-crm-sweep] projection refused', team.teamId, error.code)
    return unavailable(malformed ? 'malformed_list' : 'deployment_fault')
  }
  await auditSync(prisma, team, { etag: fresh.toolListEtag, result, requestId })
  const toolsNeedingGrant = deepCrmToolsNeedingGrant(result, fresh.descriptors)
  const toolsChangedKey = toolsNeedingGrant.length > 0
    ? deepCrmToolsChangedAlertKey(team.teamId, fresh.toolListEtag ?? now.toISOString())
    : null
  await notified(notifier.toolsSynced({
    ...scope, toolListEtag: fresh.toolListEtag, result, toolsNeedingGrant, now,
  }))
  return { teamId: team.teamId, outcome: 'synced', result, toolsChangedKey }
}

/** One tick: the due teams under the cluster-wide lock, one at a time. */
export const runDeepCrmToolsSweep = async (deps: DeepCrmSweepDeps): Promise<DeepCrmSweepResult> => {
  const identity = deps.connection.identity
  if (!identity) return { ran: false, reason: 'not_configured' }
  const signed = { ...deps, connection: { identity, mcpUrl: deps.connection.mcpUrl } }
  const outcome = await withSweepLock(deps.pool, DEEP_CRM_TOOLS_SWEEP_LOCK, async () => {
    const now = deps.now?.() ?? new Date()
    const teams = await dueTeams(deps.prisma, now, resolveDeepCrmSyncIntervalMs(deps.intervalMs))
    const outcomes: DeepCrmSweepTeamOutcome[] = []
    for (const team of teams) {
      try {
        outcomes.push(await syncTeam(signed, team, now))
      } catch (error) {
        captureWorkerRemoteFault(error, 'deepcrm_sweep', 'team_sync_failed')
        console.error('[worker.deep-crm-sweep] team sync failed', team.teamId, error)
      }
    }
    return outcomes
  })
  return outcome.ran ? { ran: true, teams: outcome.result } : { ran: false, reason: 'locked_elsewhere' }
}

/** The worker's timer: a cheap tick that only asks which teams are due. */
export const startDeepCrmToolsSweep = (
  deps: DeepCrmSweepDeps & { tickMs?: number },
): { stop: () => void } => {
  if (!deps.connection.identity) return { stop: () => undefined }
  const tickMs = positive(deps.tickMs) ?? positive(process.env.NESSIE_DEEPCRM_TOOLS_SWEEP_MS) ?? DEFAULT_TICK_MS
  const timer = setInterval(() => {
    void runDeepCrmToolsSweep(deps).catch((error: unknown) => {
      captureWorkerRemoteFault(error, 'deepcrm_sweep', 'sweep_failed')
      console.error('[worker.deep-crm-sweep] failed', error)
    })
  }, tickMs)
  return { stop: () => clearInterval(timer) }
}
