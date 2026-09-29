import type { Prisma, PrismaClient } from '@prisma/client'
import { withSweepLock, writeAuditEntry, type SweepLockPool } from '@nessie/db'
import {
  DeepCrmProjectionError,
  deepCrmToolClass,
  projectDeepCrmTeamTools,
  runWithProductTransitionLock,
  type DeepCrmProjectionResult,
} from '@nessie/mcp-manage'
import {
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmSyncStateSchema,
  type DeepCrmSyncHealth,
  type DeepCrmSyncState,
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
 * Where the sweep's outcomes that people must hear about go, after commit.
 * The owners' alerts (once per etag, once per health revision) and the
 * content-free realtime refetch of an open Access tab or app page plug in
 * here; until they exist the default says so in the log. Each event carries
 * its exactly-once key.
 */
export type DeepCrmSweepNotifier = {
  /** Every re-projection; `alertKey` is set when explicit tools were added or reclassified. */
  toolsSynced: (event: {
    organizationId: string
    teamId: string
    toolListEtag: string | null
    result: DeepCrmProjectionResult
    explicitTools: string[]
    alertKey: string | null
  }) => Promise<void>
  /** The sync identity stopped verifying: once per `healthRevision`. */
  needsReauthorization: (event: {
    organizationId: string
    teamId: string
    healthRevision: number
    alertKey: string
  }) => Promise<void>
}

const loggingNotifier: DeepCrmSweepNotifier = {
  toolsSynced: async (event) => {
    if (event.alertKey) {
      console.warn('[worker.deep-crm-sweep] DeepCRM added or changed tools that need a grant',
        { teamId: event.teamId, tools: event.explicitTools, alertKey: event.alertKey })
    }
  },
  needsReauthorization: async (event) => {
    console.warn('[worker.deep-crm-sweep] the sync identity no longer verifies; Sync as me repairs it',
      { teamId: event.teamId, alertKey: event.alertKey })
  },
}

export type DeepCrmSweepDeps = {
  prisma: PrismaClient
  pool: SweepLockPool
  connection: DeepCrmConnection
  /** The network read; tests inject it. */
  probe?: DeepCrmProbe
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

const enablementKey = (team: Pick<TeamToSync, 'organizationId' | 'teamId'>) => ({
  organizationId: team.organizationId, teamId: team.teamId, productSlug: DEEP_CRM_PRODUCT_SLUG,
})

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

const sameIdentity = (left: DeepCrmSyncState['sync']['identity'], right: DeepCrmSyncState['sync']['identity']) =>
  left.userId === right.userId && left.subject === right.subject
  && left.tokenVersion === right.tokenVersion && left.capturedAt === right.capturedAt

/**
 * Record an attempt that did not re-project: its time, and the health it
 * found. A transition bumps `healthRevision`. Nothing is written when the sync
 * identity changed meanwhile — a person pressed Sync as me, and this
 * outcome belonged to the identity they replaced.
 */
const recordAttempt = async (
  prisma: PrismaClient,
  team: TeamToSync,
  input: { health: DeepCrmSyncHealth; reason: string | null; synced: boolean; now: Date },
): Promise<{ transitioned: boolean; revision: number } | null> =>
  runWithProductTransitionLock(prisma, enablementKey(team), async (tx) => {
    const row = await tx.productTeamEnablement.findUnique({
      where: { organizationId_teamId_productSlug: enablementKey(team) },
      select: { metadata: true },
    })
    const current = DeepCrmSyncStateSchema.safeParse(row?.metadata)
    if (!current.success || !sameIdentity(current.data.sync.identity, team.state.sync.identity)) return null
    const sync = current.data.sync
    const transitioned = sync.health !== input.health
    const at = input.now.toISOString()
    const next: DeepCrmSyncState = {
      ...current.data,
      sync: {
        ...sync,
        lastAttemptAt: at,
        ...(input.synced ? { lastSyncedAt: at } : {}),
        health: input.health,
        healthReason: input.reason,
        healthRevision: sync.healthRevision + (transitioned ? 1 : 0),
      },
    }
    await tx.productTeamEnablement.update({
      where: { organizationId_teamId_productSlug: enablementKey(team) },
      data: { metadata: DeepCrmSyncStateSchema.parse(next) as unknown as Prisma.InputJsonValue },
    })
    return { transitioned, revision: next.sync.healthRevision }
  })

/** The explicit tools a projection added or reclassified to explicit: the ones that wait for an owner. */
const newExplicitTools = (result: DeepCrmProjectionResult, probe: DeepCrmProbeResult): string[] => [
  ...probe.descriptors
    .filter((descriptor) => result.added.includes(descriptor.name)
      && deepCrmToolClass(descriptor).access === 'explicit')
    .map((descriptor) => descriptor.name),
  ...result.reclassified.filter((change) => change.to === 'explicit').map((change) => change.name),
]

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
  }).catch((error: unknown) => console.error('[worker.deep-crm-sweep] audit entry not written', team.teamId, error))
}

const syncTeam = async (
  deps: DeepCrmSweepDeps & { connection: { identity: NonNullable<DeepCrmConnection['identity']>; mcpUrl: string } },
  team: TeamToSync,
  now: Date,
): Promise<DeepCrmSweepTeamOutcome> => {
  const { prisma, connection } = deps
  const notifier = deps.notify ?? loggingNotifier
  const instance = await prisma.mcpServerInstance.findFirst({
    where: { organizationId: team.organizationId, scopeType: 'team', scopeId: team.teamId,
      catalogEntry: { name: DEEP_CRM_PRODUCT_SLUG } },
    select: { id: true },
  })
  if (!instance) return { teamId: team.teamId, outcome: 'skipped', reason: 'no_instance' }
  const { identity } = team.state.sync
  const requestId = `${DEEP_CRM_TOOLS_SWEEP_LOCK}:${team.teamId}:${now.getTime()}`
  const unavailable = async (reason: string): Promise<DeepCrmSweepTeamOutcome> => {
    const recorded = await recordAttempt(prisma, team, { health: 'unavailable', reason, synced: false, now })
    return recorded ? { teamId: team.teamId, outcome: 'unavailable', reason }
      : { teamId: team.teamId, outcome: 'skipped', reason: 'identity_changed' }
  }
  const refused = async (): Promise<DeepCrmSweepTeamOutcome> => {
    const recorded = await recordAttempt(prisma, team, {
      health: 'needs_reauthorization', reason: 'uoa_refused', synced: false, now,
    })
    if (!recorded) return { teamId: team.teamId, outcome: 'skipped', reason: 'identity_changed' }
    const healthKey = recorded.transitioned ? `deep-crm-sync:${team.teamId}:${recorded.revision}` : null
    if (healthKey) {
      await notifier.needsReauthorization({
        organizationId: team.organizationId, teamId: team.teamId,
        healthRevision: recorded.revision, alertKey: healthKey,
      }).catch((error: unknown) => console.error('[worker.deep-crm-sweep] notice not sent', team.teamId, error))
    }
    return { teamId: team.teamId, outcome: 'needs_reauthorization', healthKey }
  }

  let probed: DeepCrmProbeResult
  try {
    const headers = await connection.identity.listCallHeaders({
      actor: 'human',
      identity: { subject: identity.subject, tokenVersion: identity.tokenVersion },
      team: { externalOrgId: identity.organizationId, externalTeamId: identity.teamId },
      audience: connection.mcpUrl,
      requestId,
    })
    probed = await (deps.probe ?? probeDeepCrmTools)({
      transport: deepCrmCallTransport({ identity: connection.identity, mcpUrl: connection.mcpUrl, headers }),
      knownEtag: team.state.sync.toolListEtag,
    })
  } catch (error) {
    const failure = classifyDeepCrmCallFailure(error)
    if (failure.kind === 'identity') return refused()
    if (failure.kind === 'fault') {
      console.error('[worker.deep-crm-sweep] DeepCRM refused Nessie', team.teamId, failure.reason)
    }
    return unavailable(failure.kind === 'fault' ? 'deployment_fault' : 'deepcrm_unreachable')
  }

  if (probed.guides === null) {
    const recorded = await recordAttempt(prisma, team, { health: 'ok', reason: null, synced: true, now })
    return recorded ? { teamId: team.teamId, outcome: 'unchanged' }
      : { teamId: team.teamId, outcome: 'skipped', reason: 'identity_changed' }
  }
  let result: DeepCrmProjectionResult
  try {
    result = await prisma.$transaction((tx) => projectDeepCrmTeamTools(tx, {
      organizationId: team.organizationId,
      teamId: team.teamId,
      instanceId: instance.id,
      descriptors: probed.descriptors,
      toolListEtag: probed.etag,
      guides: probed.guides ?? [],
      now,
    }), { timeout: 60_000 })
  } catch (error) {
    if (!(error instanceof DeepCrmProjectionError)) throw error
    if (error.code === 'DEEP_CRM_SYNC_IDENTITY_WRONG_TEAM') return refused()
    const malformed = error.code === 'DEEP_CRM_TOOL_LIST_MALFORMED' || error.code === 'DEEP_CRM_TOOL_NAME_TOO_LONG'
    if (!malformed) console.error('[worker.deep-crm-sweep] projection refused', team.teamId, error.code)
    return unavailable(malformed ? 'malformed_list' : 'deployment_fault')
  }
  await auditSync(prisma, team, { etag: probed.etag, result, requestId })
  const explicit = newExplicitTools(result, probed)
  const toolsChangedKey = explicit.length > 0
    ? `deep-crm-tools-changed:${team.teamId}:${probed.etag ?? now.toISOString()}`
    : null
  await notifier.toolsSynced({
    organizationId: team.organizationId, teamId: team.teamId, toolListEtag: probed.etag, result,
    explicitTools: explicit, alertKey: toolsChangedKey,
  }).catch((error: unknown) => console.error('[worker.deep-crm-sweep] notice not sent', team.teamId, error))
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
      console.error('[worker.deep-crm-sweep] failed', error)
    })
  }, tickMs)
  return { stop: () => clearInterval(timer) }
}
