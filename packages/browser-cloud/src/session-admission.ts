import { Prisma } from '@prisma/client'
import { DEFAULT_BROWSER_VIEWPORT, type BrowserViewport } from '@nessie/schemas'

import type { BrowserbaseClient, BrowserbaseSession } from './browserbase-client.js'
import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError, isCloudBrowserError } from './errors.js'
import { openSecret, AT_REST_SECRET_PURPOSE } from '@nessie/runtime'

import { sealConnectCapability } from './session-capability.js'
import {
  BLOCKING_SESSION_STATUSES,
  cloudBrowserSettings,
  loadClient,
  markConnectionNeedsAttention,
  resolveConnectionForRun,
  type CloudBrowserDeps,
  type ResolvedConnection,
} from './session-foundation.js'

export type OpenSessionInput = {
  organizationId: string
  /**
   * Null when a person resumed the browser from the conversation: no run will
   * end it, so it gets the idle TTL rather than the run TTL.
   */
  runId: string | null
  threadId: string
  /** Null only for a person's direct session, which has no run either. */
  agentId: string | null
  /**
   * The versioned at-rest key ring. The connect URL is sealed with it and
   * written beside the `active` flip, so a worker that did not open this
   * session can still re-attach — see `session-capability.ts`.
   */
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  /**
   * The cross-origin write gate to store with it, serialised by the caller
   * (the worker owns its shape). An `active` row always carries one, so a
   * re-attaching worker can tell "no gate persisted" — which escalates — from
   * "a gate that permits this".
   */
  originGate: Prisma.InputJsonValue
  /** The channel's team, which is one level of the connection cascade. */
  teamId: string | null
  requestedByUserId: string | null
  /** A validated connection for a narrowly scoped package lifecycle. */
  connectionOverride?: ResolvedConnection
  /**
   * A caller-authored deadline. It can be no later than the deployment's hard
   * session TTL; a no-run session must not substitute the ordinary resume-idle
   * window for this explicit task ceiling.
   */
  expiresAt?: Date
  /**
   * Ride a login store instead of a throwaway session. The caller resolves
   * it (connection rules live in `agent-browser.ts`); this module keeps one
   * live browser per store — a second owner joins the browser already running
   * on it — and marks a new browser authenticated when the store already
   * carries human logins.
   */
  agentBrowser?: {
    id: string
    connectionId: string
    browserbaseContextId: string
    /** Any recorded login makes every read through it that person's material. */
    hasLogins: boolean
    /**
     * The window this browser opens at, from its own row. Required rather
     * than optional on purpose: Browserbase fixes the window at creation and
     * never again, so a call site that forgot to pass one would open the
     * browser at the wrong size for its whole life with nothing to notice it.
     * Making it required is what has tsc name every construction site the
     * moment a new one appears.
     */
    viewport: BrowserViewport
  }
  /**
   * The kind of session this live browser is. A browser on a login store
   * takes the store's kind; one with none is private unless the caller says
   * otherwise (a temporary personal grant is personal).
   */
  sessionKind?: 'team' | 'personal' | 'private'
  /** Optional starting URL, navigated after attach. */
  url?: string
  /** A fresh no-context session may have its own structural viewport. */
  viewport?: BrowserViewport
}

/**
 * The window a session opens at. A throwaway browser has no row to remember a
 * size, so it gets the same laptop window a never-sized durable browser does —
 * one default, stated once, rather than each path inventing its own.
 */
const viewportForSession = (input: OpenSessionInput): BrowserViewport =>
  input.viewport ?? input.agentBrowser?.viewport ?? DEFAULT_BROWSER_VIEWPORT

export type OpenSessionResult = {
  /** The owner's row: this run's, or this person's, use of the browser. */
  sessionId: string
  browserId: string
  browserbaseSessionId: string
  connectUrl: string
  expiresAt: Date
  /**
   * True when the owner joined a browser already running on the store. A
   * joiner opens its own first tab; the opener of a new browser holds the
   * page the browser starts on (`attachOwnedPage`'s `claimUnheld`).
   */
  joined: boolean
}

const BROWSER_IN_TRANSITION = 'This saved browser is starting or stopping for someone else. Try again in a moment, or open a throwaway browser instead.'

/**
 * Join the store's live browser, or claim a new one and create the remote
 * browser.
 *
 * Rows are inserted first precisely so the claim is atomic: the
 * one-live-browser-per-store and one-owner-per-run-kind partial unique indexes
 * refuse a second concurrent open, and the concurrency cap — counted in
 * browsers, never in owners — is checked under an advisory lock rather than
 * read-then-written (a count-then-insert admits N past the cap under fan-out).
 */
export const openCloudBrowserSession = async (
  deps: CloudBrowserDeps,
  input: OpenSessionInput,
): Promise<OpenSessionResult> => {
  const settings = cloudBrowserSettings()
  const now = deps.now?.() ?? new Date()
  const hardExpiresAt = new Date(now.getTime() + settings.ttlMs)
  const defaultExpiresAt = input.runId === null
    ? new Date(now.getTime() + settings.resumeIdleMs)
    : hardExpiresAt
  const expiresAt = input.expiresAt
    ? new Date(Math.min(input.expiresAt.getTime(), hardExpiresAt.getTime()))
    : defaultExpiresAt
  if (expiresAt <= now) {
    throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.EXPIRED, 'This browser access has expired.')
  }

  // Checked before anything is claimed or created: sealing the connect URL is
  // not optional — a session nobody but this process can re-attach to is the
  // defect this argument exists to close — and a deployment missing the secret
  // must find out before it has paid for a browser it cannot hand on.
  if (!input.encryptionSecret) {
    throw new CloudBrowserError(
      CLOUD_BROWSER_ERROR_CODES.NO_CONNECTION,
      'This deployment has no at-rest encryption key ring configured, so a cloud browser '
        + 'session cannot be stored for other workers to resume. Set NESSIE_ENCRYPTION_*.',
    )
  }

  // A durable browser dictates its own connection: its context belongs to
  // the account that created it and cannot be opened with another key.
  const connection = input.connectionOverride ?? (input.agentBrowser
    ? await deps.prisma.cloudBrowserConnection.findFirst({
      where: {
        id: input.agentBrowser.connectionId,
        organizationId: input.organizationId,
        status: 'active',
        // A saved context does not grant another team (or person) access to
        // its account. An unattended run can only use a shared connection.
        OR: [
          { scope: 'organization' },
          ...(input.teamId ? [{ scope: 'team' as const, teamId: input.teamId }] : []),
          ...(input.requestedByUserId ? [{ scope: 'user' as const, userId: input.requestedByUserId }] : []),
        ],
      },
      select: { id: true, scope: true, projectId: true, apiKeyRef: true },
    })
    : await resolveConnectionForRun(deps.prisma, {
      organizationId: input.organizationId,
      requestedByUserId: input.requestedByUserId,
      teamId: input.teamId,
    }))
  if (!connection) {
    throw new CloudBrowserError(
      CLOUD_BROWSER_ERROR_CODES.NO_CONNECTION,
      input.agentBrowser
        ? 'This saved browser belongs to a connection unavailable for this work. '
          + 'A scheduled run requires a matching team or company connection.'
        : 'No Browserbase account is connected for this team.',
    )
  }

  type Admission =
    | { kind: 'joined'; ownerId: string; browserId: string; browserbaseSessionId: string; ciphertext: string; expiresAt: Date }
    | { kind: 'created'; connection: ResolvedConnection; ownerId: string; browserId: string }
  let admission: Admission
  try {
    admission = await deps.prisma.$transaction(async (tx): Promise<Admission> => {
      // Disconnect and credential rotation take this same parent-row lock.
      // Once this returns, neither can remove or re-key the connection until
      // the allocating row is committed and therefore visible to their
      // blocking-session check.
      const locked = await tx.$queryRaw<Array<{
        apiKeyRef: string
        id: string
        projectId: string | null
        scope: ResolvedConnection['scope']
      }>>(Prisma.sql`SELECT id, scope, project_id AS "projectId", api_key_ref AS "apiKeyRef"
        FROM cloud_browser_connections
        WHERE id = ${connection.id}::uuid
          AND organization_id = ${input.organizationId}::uuid
          AND status = 'active'
        FOR UPDATE`)
      const activeConnection = locked[0]
      if (!activeConnection) {
        throw new CloudBrowserError(
          CLOUD_BROWSER_ERROR_CODES.NO_CONNECTION,
          'This Browserbase connection was disconnected. Reconnect it before opening a browser.',
        )
      }
      let storeKind: 'team' | 'personal' | null = null
      // Serialize the cap check, and the choice between joining and opening,
      // against concurrent opens in this organization.
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`cloud-browser:${input.organizationId}`}, 0))`,
      )
      if (input.agentBrowser) {
        // Reset takes this exact row lock before it checks for browsers. The
        // parent lock fences connection changes; this child lock fences a
        // reset from tombstoning the context after this admission checked it.
        const browsers = await tx.$queryRaw<Array<{ connectionId: string; id: string; kind: 'team' | 'personal' }>>(
          Prisma.sql`SELECT id, connection_id AS "connectionId", kind::text AS kind
            FROM agent_browsers
            WHERE id = ${input.agentBrowser.id}::uuid
              AND status = 'active'
            FOR UPDATE`,
        )
        if (browsers[0]?.connectionId !== activeConnection.id) {
          throw new CloudBrowserError(
            CLOUD_BROWSER_ERROR_CODES.NO_CONNECTION,
            'This agent’s browser was reset. Open it again to get a fresh one.',
          )
        }
        storeKind = browsers[0].kind
        // One live browser per store: a second owner joins it, in tabs of its
        // own, rather than opening another browser on the same context.
        const running = await tx.cloudBrowser.findFirst({
          where: { agentBrowserId: input.agentBrowser.id, status: { in: [...BLOCKING_SESSION_STATUSES] } },
          select: { id: true },
        })
        if (running) {
          // Held against the last owner's release, which takes the same lock
          // before it ends the browser.
          await tx.$queryRaw(Prisma.sql`SELECT id FROM cloud_browsers WHERE id = ${running.id}::uuid FOR UPDATE`)
          const live = await tx.cloudBrowser.findUniqueOrThrow({
            where: { id: running.id },
            select: {
              browserbaseSessionId: true, connectCapabilityCiphertext: true, expiresAt: true, status: true,
            },
          })
          if (
            live.status !== 'active' || !live.connectCapabilityCiphertext || !live.browserbaseSessionId
            || live.expiresAt <= now
          ) {
            throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.SESSION_ALREADY_OPEN, BROWSER_IN_TRANSITION)
          }
          const owner = await tx.cloudBrowserSession.create({
            data: {
              organizationId: input.organizationId,
              browserId: running.id,
              runId: input.runId,
              threadId: input.threadId,
              agentId: input.agentId,
              requestedByUserId: input.requestedByUserId,
              sessionKind: storeKind,
              status: 'active',
              originGate: input.originGate,
              expiresAt: new Date(Math.min(expiresAt.getTime(), live.expiresAt.getTime())),
            },
            select: { id: true, expiresAt: true },
          })
          return {
            kind: 'joined',
            ownerId: owner.id,
            browserId: running.id,
            browserbaseSessionId: live.browserbaseSessionId,
            ciphertext: live.connectCapabilityCiphertext,
            expiresAt: owner.expiresAt,
          }
        }
      }
      const live = await tx.cloudBrowser.count({
        where: {
          organizationId: input.organizationId,
          status: { in: [...BLOCKING_SESSION_STATUSES] },
        },
      })
      if (live >= settings.maxConcurrent) {
        throw new CloudBrowserError(
          CLOUD_BROWSER_ERROR_CODES.CAPACITY,
          `This team already has ${live} cloud browsers open. Close one and retry.`,
        )
      }
      const sessionKind = storeKind ?? input.sessionKind ?? 'private'
      const browser = await tx.cloudBrowser.create({
        data: {
          organizationId: input.organizationId,
          connectionId: activeConnection.id,
          agentBrowserId: input.agentBrowser?.id ?? null,
          sessionKind,
          requestedByUserId: input.requestedByUserId,
          // Monotone from the first moment: a browser carrying somebody's
          // login makes everything read through it their material, and this
          // must be true before any page is fetched, not after.
          authenticated: input.agentBrowser?.hasLogins ?? false,
          status: 'allocating',
          interactionTransport: 'mediated',
          viewportWidth: viewportForSession(input).width,
          viewportHeight: viewportForSession(input).height,
          expiresAt: hardExpiresAt,
        },
        select: { id: true },
      })
      const owner = await tx.cloudBrowserSession.create({
        data: {
          organizationId: input.organizationId,
          browserId: browser.id,
          runId: input.runId,
          threadId: input.threadId,
          agentId: input.agentId,
          requestedByUserId: input.requestedByUserId,
          sessionKind,
          status: 'allocating',
          expiresAt,
        },
        select: { id: true },
      })
      return { kind: 'created', connection: activeConnection, ownerId: owner.id, browserId: browser.id }
    })
  } catch (error) {
    if (isCloudBrowserError(error)) throw error
    if (
      error instanceof Prisma.PrismaClientKnownRequestError
      && error.code === 'P2002'
    ) {
      // Which claim refused matters to the model: its own run already holds a
      // browser of that kind, or this agent (or person) is already in this
      // browser from another run.
      const target = String((error.meta as { target?: unknown } | undefined)?.target ?? '')
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.SESSION_ALREADY_OPEN,
        // Prisma names the index, or its columns: either form is matched.
        target.includes('run')
          ? 'This run already has a browser of that kind open. Keep using it, or close it before opening another.'
          : target.includes('person') || target.includes('requested_by')
            ? 'You already have this browser open. Keep using it there.'
            : target.includes('browser_agent') || (target.includes('browser_id') && target.includes('agent_id'))
              ? 'This browser is already open for this agent in another run. Wait for it to finish, or open a throwaway browser instead.'
              : BROWSER_IN_TRANSITION,
      )
    }
    throw error
  }

  if (admission.kind === 'joined') {
    // The browser is already running: nothing to create and nothing new to
    // bill. The owner dials the browser's own capability.
    let connectUrl: string
    try {
      connectUrl = openSecret(
        input.encryptionSecret, admission.ciphertext, AT_REST_SECRET_PURPOSE.browserSessionCapability,
      )
    } catch (error) {
      await deps.prisma.cloudBrowserSession.updateMany({
        where: { id: admission.ownerId },
        data: { status: 'failed', endedAt: new Date(), releasedBy: 'open_failed', lastError: (error as Error).message.slice(0, 500) },
      })
      throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.NO_SESSION, 'This browser cannot be reached from here.')
    }
    return {
      sessionId: admission.ownerId,
      browserId: admission.browserId,
      browserbaseSessionId: admission.browserbaseSessionId,
      connectUrl,
      expiresAt: admission.expiresAt,
      joined: true,
    }
  }

  let client: BrowserbaseClient | null = null
  let remoteSession: BrowserbaseSession | null = null
  try {
    client = await loadClient(deps, admission.connection)
    remoteSession = await client.createSession({
      timeoutSeconds: Math.ceil(settings.ttlMs / 1000),
      // A saved-login browser is shared: it must outlive the connection that
      // opened it (a `keepAlive=false` session ends when its opener's
      // connection drops, other connections or not — measured in the provider
      // proof), and ends only through the last owner's release or the reaper.
      keepAlive: input.runId === null || Boolean(input.agentBrowser),
      viewport: viewportForSession(input),
      ...(input.agentBrowser
        ? { contextId: input.agentBrowser.browserbaseContextId, persistContext: true }
        : {}),
    })
    if (input.agentBrowser) {
      await deps.prisma.agentBrowser
        .update({ where: { id: input.agentBrowser.id }, data: { lastUsedAt: new Date() } })
        .catch(() => undefined)
    }
    const created = remoteSession
    const activated = await deps.prisma.$transaction(async (tx) => {
      const browser = await tx.cloudBrowser.updateMany({
        where: { id: admission.browserId, status: 'allocating' },
        data: {
          status: 'active',
          browserbaseSessionId: created.id,
          connectCapabilityCiphertext: sealConnectCapability(input.encryptionSecret, created.connectUrl),
        },
      })
      const owner = await tx.cloudBrowserSession.updateMany({
        where: { id: admission.ownerId, status: 'allocating' },
        data: { status: 'active', originGate: input.originGate },
      })
      return browser.count === 1 && owner.count === 1
    })
    if (!activated) {
      throw new Error('Cloud browser session was no longer allocating after Browserbase created it.')
    }
    return {
      sessionId: admission.ownerId,
      browserId: admission.browserId,
      browserbaseSessionId: remoteSession.id,
      connectUrl: remoteSession.connectUrl,
      expiresAt,
      joined: false,
    }
  } catch (error) {
    if (remoteSession && client) {
      let stopped = false
      try {
        await client.endSession(remoteSession.id)
        stopped = true
      } catch {
        // A known remote session remains blocking until a reaper confirms it.
      }
      await deps.prisma.cloudBrowser.updateMany({
        where: { id: admission.browserId },
        data: stopped
          ? {
            browserbaseSessionId: remoteSession.id,
            endedAt: new Date(),
            releasedBy: 'open_persist_failed',
            status: 'released',
          }
          : {
            browserbaseSessionId: remoteSession.id,
            lastError: (error as Error).message.slice(0, 500),
            releasedBy: 'open_persist_failed',
            status: 'unknown',
          },
      }).catch(() => undefined)
    } else {
      await deps.prisma.cloudBrowser.updateMany({
        where: { id: admission.browserId },
        data: {
          status: 'failed',
          endedAt: new Date(),
          releasedBy: 'open_failed',
          lastError: (error as Error).message.slice(0, 500),
        },
      })
    }
    await deps.prisma.cloudBrowserSession.updateMany({
      where: { id: admission.ownerId },
      data: {
        status: 'failed',
        endedAt: new Date(),
        releasedBy: 'open_failed',
        lastError: (error as Error).message.slice(0, 500),
      },
    }).catch(() => undefined)
    if (isCloudBrowserError(error) && error.code === CLOUD_BROWSER_ERROR_CODES.AUTH_FAILED) {
      await markConnectionNeedsAttention(deps.prisma, {
        connectionId: admission.connection.id,
        reason: 'auth_failed',
        detail: error.message,
      })
    }
    throw error
  }
}
