import { ExecutorScopeSchema, ExecutorMachineStatsSchema, ExecutorPlatformFactsSchema } from '@nessie/schemas'
import type {
  ExecutorMachineStatsView, ExecutorPlatformFacts, ExecutorProfile, ExecutorScope,
} from '@nessie/schemas'

type ExecutorRow = {
  teamAccess?: { everyone: boolean } | null
  _count?: { projectAccess: number }
  id: string
  organizationId: string
  projectId: string | null
  scopeKind: 'private' | 'project' | 'organization'
  pairingOwnerUserId: string
  label: string
  profiles: ExecutorProfile[]
  platformFacts: unknown
  machineStats?: unknown
  machineStatsObservedAt?: Date | null
  machineKeyFingerprint: string | null
  status: 'pending_pairing' | 'online' | 'offline' | 'paused' | 'draining' | 'revoked' | 'error'
  authorizationRevision: number
  lastSeenAt: Date | null
  statusDetail: string | null
  createdAt: Date
  updatedAt: Date
}

export type ExecutorRecord = {
  sharedWithTeam?: boolean
  /**
   * Whether the person reading the list paired this machine. Present only on a
   * list read for a person, so Your computers can split what they paired from
   * what others share with them without naming anybody's account.
   */
  pairedByViewer?: boolean
  id: string
  scope: ExecutorScope
  label: string
  profiles: ExecutorProfile[]
  /** Read-only host facts the daemon stated under its own signature. */
  platformFacts?: ExecutorPlatformFacts
  /**
   * How hard the machine was working when it last said. Anyone who may see
   * the computer sees this: it is the one fact that answers "can I send work
   * there now", and it names nothing running on it.
   */
  machineStats?: ExecutorMachineStatsView
  machineKeyFingerprint?: string
  status: ExecutorRow['status']
  authorizationRevision: number
  lastSeenAt?: string
  statusDetail?: string
  createdAt: string
  updatedAt: string
}

// A row written before the platform contract widened states no supervisor or
// sandbox backend, so it reads as absent rather than half-guessed; the daemon
// replaces it with its next proposed revision.
const platformFactsFor = (stored: unknown): { platformFacts?: ExecutorPlatformFacts } => {
  const parsed = ExecutorPlatformFactsSchema.safeParse(stored)
  return parsed.success ? { platformFacts: parsed.data } : {}
}

/**
 * A reading from a daemon older than a field, or one a platform answered
 * oddly, is dropped whole rather than half-shown: a half-parsed load is a
 * number a person would act on.
 */
const machineStatsFor = (
  stored: unknown, observedAt: Date | null | undefined,
): { machineStats?: ExecutorMachineStatsView } => {
  if (!observedAt) return {}
  const parsed = ExecutorMachineStatsSchema.safeParse(stored)
  return parsed.success ? { machineStats: { observedAt: observedAt.toISOString(), stats: parsed.data } } : {}
}

export const recordFromRow = (row: ExecutorRow, viewerUserId?: string): ExecutorRecord => ({
  id: row.id,
  sharedWithTeam: Boolean(row.teamAccess?.everyone || row._count?.projectAccess),
  ...(viewerUserId ? { pairedByViewer: row.pairingOwnerUserId === viewerUserId } : {}),
  scope: ExecutorScopeSchema.parse(row.scopeKind === 'project'
    ? { kind: 'project', organizationId: row.organizationId, projectId: row.projectId! }
    : { kind: row.scopeKind, organizationId: row.organizationId }),
  label: row.label,
  profiles: row.profiles,
  ...platformFactsFor(row.platformFacts),
  ...machineStatsFor(row.machineStats, row.machineStatsObservedAt),
  ...(row.machineKeyFingerprint ? { machineKeyFingerprint: row.machineKeyFingerprint } : {}),
  status: row.status,
  authorizationRevision: row.authorizationRevision,
  ...(row.lastSeenAt ? { lastSeenAt: row.lastSeenAt.toISOString() } : {}),
  ...(row.statusDetail ? { statusDetail: row.statusDetail } : {}),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})
