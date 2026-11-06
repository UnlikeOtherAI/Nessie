import { ExecutorScopeSchema, ExecutorPlatformFactsSchema } from '@nessie/schemas'
import { type ExecutorSoftwareStatus } from '@nessie/schemas'
import type { ExecutorPlatformFacts, ExecutorProfile, ExecutorScope } from '@nessie/schemas'
import { executorSoftwareRecord } from './executor-software-records.js'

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
  softwareStatus?: unknown
  softwareObservedAt?: Date | null
  softwareConnectionEpoch?: bigint | null
  softwareUpdateRequest?: unknown
  activeConnectionEpoch?: bigint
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
  software?: ExecutorSoftwareStatus
  softwareObservedAt?: string
  softwareUpdateRequested?: boolean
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

export const recordFromRow = (row: ExecutorRow, viewerUserId?: string): ExecutorRecord => ({
  ...executorSoftwareRecord(row),
  id: row.id,
  sharedWithTeam: Boolean(row.teamAccess?.everyone || row._count?.projectAccess),
  ...(viewerUserId ? { pairedByViewer: row.pairingOwnerUserId === viewerUserId } : {}),
  scope: ExecutorScopeSchema.parse(row.scopeKind === 'project'
    ? { kind: 'project', organizationId: row.organizationId, projectId: row.projectId! }
    : { kind: row.scopeKind, organizationId: row.organizationId }),
  label: row.label,
  profiles: row.profiles,
  ...platformFactsFor(row.platformFacts),
  ...(row.machineKeyFingerprint ? { machineKeyFingerprint: row.machineKeyFingerprint } : {}),
  status: row.status,
  authorizationRevision: row.authorizationRevision,
  ...(row.lastSeenAt ? { lastSeenAt: row.lastSeenAt.toISOString() } : {}),
  ...(row.statusDetail ? { statusDetail: row.statusDetail } : {}),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})
