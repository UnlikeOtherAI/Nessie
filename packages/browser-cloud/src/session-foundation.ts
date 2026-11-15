import type { PrismaClient } from '@prisma/client'
import { type EncryptionKeyRingInput } from '@nessie/runtime'
import type { ConnectionScope } from './connection-management.js'

import {
  createBrowserbaseClient,
  type BrowserbaseClient,
  type BrowserbaseCredentials,
} from './browserbase-client.js'
import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError } from './errors.js'
import type { CloudBrowserBilling } from './billing.js'
import type { CdpClient } from './cdp-client.js'

/**
 * Connection resolution and the session state machine.
 *
 * Browser-hours are money, so nothing here treats a remote session as a
 * boolean. A create that times out may still have produced a paid session,
 * which is why the row is written `allocating` *before* the remote call and
 * only reaches `active` once Browserbase has confirmed an id.
 */

export type SecretResolve = (ref: string) => Promise<string | null>

export type CloudBrowserDeps = {
  prisma: PrismaClient
  /** Required for admission; absent means no paid browser may be created. */
  billing?: CloudBrowserBilling
  resolveSecret: SecretResolve
  /**
   * The versioned at-rest key ring, which unseals a session's connect
   * capability. Needed to capture a resumed session's tabs before it is
   * released, since no worker holds a socket to it; absent, that capture is
   * skipped.
   */
  encryptionSecret?: EncryptionKeyRingInput
  /** Test seam. */
  clientFactory?: (credentials: BrowserbaseCredentials) => BrowserbaseClient
  /** Test seam for the capture that dials a resumed session itself. */
  connect?: (connectUrl: string) => Promise<CdpClient>
  now?: () => Date
}

export type ResolvedConnection = {
  id: string
  scope: ConnectionScope
  /** Null unless this connection was made before the project id was dropped. */
  projectId: string | null
  apiKeyRef: string
}


/** Statuses that hold the one-live-session-per-run partial unique index. */
export const LIVE_SESSION_STATUSES = ['allocating', 'active', 'releasing'] as const
/**
 * States that may still own a remote browser. `unknown` is deliberately not
 * drivable, but it blocks reuse, reset, disconnect and capacity admission
 * until Browserbase confirms the stop.
 */
export const BLOCKING_SESSION_STATUSES = [...LIVE_SESSION_STATUSES, 'unknown'] as const

const DEFAULT_TTL_MS = 10 * 60 * 1000
/**
 * A session a person resumed from the chat has no run to end it. It lives on
 * this idle window instead, extended by every read of its live view while the
 * column is open, and capped at the ordinary TTL so a tab left open in a
 * forgotten window cannot bill past what a run could.
 */
const DEFAULT_RESUME_IDLE_MS = 5 * 60 * 1000
/** A deployment ceiling the model can never argue past. */
const MAX_TTL_MS = 30 * 60 * 1000
const DEFAULT_MAX_CONCURRENT = 3

export const cloudBrowserSettings = (env: NodeJS.ProcessEnv = process.env): {
  ttlMs: number
  resumeIdleMs: number
  maxConcurrent: number
} => {
  const ttl = Number(env.NESSIE_BROWSER_CLOUD_TTL_MS ?? DEFAULT_TTL_MS)
  const idle = Number(env.NESSIE_BROWSER_CLOUD_RESUME_IDLE_MS ?? DEFAULT_RESUME_IDLE_MS)
  const concurrent = Number(env.NESSIE_BROWSER_CLOUD_MAX_CONCURRENT ?? DEFAULT_MAX_CONCURRENT)
  const ttlMs = Number.isFinite(ttl) && ttl > 0 ? Math.min(ttl, MAX_TTL_MS) : DEFAULT_TTL_MS
  return {
    ttlMs,
    resumeIdleMs:
      Number.isFinite(idle) && idle > 0 ? Math.min(idle, ttlMs) : Math.min(DEFAULT_RESUME_IDLE_MS, ttlMs),
    maxConcurrent:
      Number.isFinite(concurrent) && concurrent > 0 ? concurrent : DEFAULT_MAX_CONCURRENT,
  }
}

/** Provider custody is instance-wide; browser content remains tenant-scoped. */
export const resolveConnectionForRun = async (
  prisma: Pick<PrismaClient, 'cloudBrowserConnection'>,
  _input: {
    organizationId: string
    teamId: string | null
    requestedByUserId: string | null
  },
): Promise<ResolvedConnection | null> => prisma.cloudBrowserConnection.findFirst({
  where: { scope: 'platform', organizationId: null, status: 'active' },
  select: { id: true, scope: true, projectId: true, apiKeyRef: true },
})

export const loadClient = async (
  deps: CloudBrowserDeps,
  connection: ResolvedConnection,
): Promise<BrowserbaseClient> => {
  const apiKey = await deps.resolveSecret(connection.apiKeyRef)
  if (!apiKey) {
    throw new CloudBrowserError(
      CLOUD_BROWSER_ERROR_CODES.AUTH_FAILED,
      'The stored Browserbase key could not be read. Reconnect the account.',
    )
  }
  const credentials = { apiKey, projectId: connection.projectId }
  return deps.clientFactory
    ? deps.clientFactory(credentials)
    : createBrowserbaseClient(credentials)
}

/**
 * A capability that can stop working owns the way a person finds out: a
 * rejected key claims `needs_attention` with a persisted reason, so the
 * surface can name the remedy and the toolset stops advertising a browser.
 * The transition is a conditional UPDATE, so concurrent failures alert once.
 */
export const markConnectionNeedsAttention = async (
  prisma: Pick<PrismaClient, 'cloudBrowserConnection'>,
  input: { connectionId: string; reason: string; detail: string },
): Promise<boolean> => {
  const updated = await prisma.cloudBrowserConnection.updateMany({
    where: { id: input.connectionId, status: 'active' },
    data: {
      status: 'needs_attention',
      healthReason: input.reason,
      healthDetail: input.detail.slice(0, 500),
      healthCheckedAt: new Date(),
      healthRevision: { increment: 1 },
    },
  })
  return updated.count === 1
}
