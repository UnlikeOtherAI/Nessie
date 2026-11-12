/**
 * Data sources: creation, probe, refresh, and the write-only credential path.
 *
 * The credential rules here are the ones that keep "an agent may set a secret"
 * safe (plan §11.4):
 *
 * - plaintext is accepted once and immediately minted to a `secret_dashboard_*`
 *   reference; no read path returns the reference, the ciphertext, or a length;
 * - attaching a credential LOCKS the source's origin, method and auth
 *   placement. Changing any of them revokes the secret and disables refresh, so
 *   an existing credentialed source cannot be re-pointed at another host;
 * - there is no test/echo tool, so a secret cannot be read back through a
 *   diagnostic.
 *
 * Together those mean an agent can attach a key it was handed, and can never
 * obtain or redirect one that already exists — which was always the real
 * attack, not who is permitted to type.
 */

import { isDeepStrictEqual } from 'node:util'
import { currentDashboardActor } from './dashboard-actor.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  DashboardOutputColumnsSchema,
  type DashboardOutputColumn,
} from '@nessie/schemas'
import { compileSandboxedJmespath } from '@nessie/team-admin'
import {
  buildSourceUrl,
  type DashboardEgressPolicy,
} from '../source-fetch.js'
import { probeDashboardSource, type DashboardProbeResult } from '../probe.js'
import { captureDashboardSourceEpoch, prepareDashboardSourceAuthority, consumeDashboardSourceAuthority } from './dashboard-source-authority.js'
import { dashboardTransactionContext, DashboardServiceError, type DashboardContext } from './dashboards.js'
import {
  dashboardSourceWhere, selectedDashboardSourceTeam, canReadDashboardSourceBasis,
  canAccessHttpSource, assertHttpSourceAccess,
} from './dashboard-source-access.js'

export type CredentialStore = {
  /** Returns a server-minted ref. Plaintext never leaves this call. */
  put: (organizationId: string, plaintext: string) => Promise<string>
  delete: (ref: string) => Promise<void>
  resolve: (ref: string) => Promise<string | null>
}

const REFRESH_INTERVAL_PRESETS = [5, 15, 60, 360, 1440]

const assertColumns = (value: unknown): DashboardOutputColumn[] => {
  const parsed = DashboardOutputColumnsSchema.safeParse(value)
  if (!parsed.success) {
    throw new DashboardServiceError(
      400,
      'DASHBOARD_SOURCE_COLUMNS_INVALID',
      parsed.error.issues.map((issue) => issue.message).join('; '),
    )
  }
  return parsed.data
}

const assertTransform = (transform: string): void => {
  const error = compileSandboxedJmespath(transform)
  if (error) {
    throw new DashboardServiceError(400, 'DASHBOARD_SOURCE_TRANSFORM_INVALID', error)
  }
}

const assertInterval = (mode: string, minutes: number | undefined): void => {
  if (mode === 'manual') {
    if (minutes != null) {
      throw new DashboardServiceError(
        400,
        'DASHBOARD_SOURCE_INTERVAL_INVALID',
        'a manual source carries no interval',
      )
    }
    return
  }
  if (!minutes || !REFRESH_INTERVAL_PRESETS.includes(minutes)) {
    throw new DashboardServiceError(
      400,
      'DASHBOARD_SOURCE_INTERVAL_INVALID',
      `interval must be one of ${REFRESH_INTERVAL_PRESETS.join(', ')} minutes`,
    )
  }
}

export type CreateSourceInput = {
  sourceId?: string
  name: string
  origin: string
  path?: string
  queryParams?: Record<string, string | number | boolean>
  transform: string
  outputColumns?: unknown
  refreshMode?: 'manual' | 'interval'
  intervalMinutes?: number
  createdByType?: 'user' | 'agent'
}

export const createDashboardSource = async (
  context: DashboardContext,
  input: CreateSourceInput,
  policy: DashboardEgressPolicy,
) => {
  const { prisma, actor } = context
  const columns = assertColumns(input.outputColumns)
  assertTransform(input.transform)
  const refreshMode = input.refreshMode ?? 'manual'
  assertInterval(refreshMode, input.intervalMinutes)

  // Validated at write time as well as fetch time, so a source that could never
  // be fetched cannot be saved and left to fail silently on a schedule.
  buildSourceUrl({ origin: input.origin, path: input.path ?? '/' }, policy)

  if (input.sourceId) {
    const save = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM dashboard_data_sources WHERE id = ${input.sourceId}::uuid FOR UPDATE`
      const current = await tx.dashboardDataSource.findFirst({
        where: { ...dashboardSourceWhere(context), id: input.sourceId, kind: 'http' },
      })
      if (!current) throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
      await assertHttpSourceAccess(dashboardTransactionContext(context, tx), current, 'manage')
      // An explicit edit may retire an old secret, but cannot adopt its authority.
      const needsCredential = Boolean(current.credentialRef)
      const source = await tx.dashboardDataSource.update({ where: { id: current.id }, data: {
        name: input.name, origin: input.origin, path: input.path ?? '/',
        queryParams: (input.queryParams ?? {}) as Prisma.InputJsonValue,
        transform: input.transform, outputColumns: columns as unknown as Prisma.InputJsonValue,
        refreshMode, intervalMinutes: input.intervalMinutes ?? null,
        nextRunAt: refreshMode === 'interval' ? new Date() : null,
        ...(needsCredential ? { credentialRef: null, credentialMode: null, credentialHeader: null,
          currentAuthorityEpochId: null, refreshAttemptId: null, claimedAt: null, nextRunAt: null,
          lastErrorCode: 'SOURCE_CREDENTIAL_REVOKED' } : {}),
      } })
      if (!needsCredential) await captureDashboardSourceEpoch(dashboardTransactionContext(context, tx), source)
      return source
    }
    return '$transaction' in prisma ? prisma.$transaction(save) : save(prisma)
  }
  try {
    const create = async (tx: Prisma.TransactionClient) => {
      const source = await tx.dashboardDataSource.create({
        data: {
          organizationId: actor.organizationId,
          teamId: selectedDashboardSourceTeam(context),
          name: input.name,
          origin: input.origin,
          path: input.path ?? '/',
          queryParams: (input.queryParams ?? null) as Prisma.InputJsonValue,
          transform: input.transform,
          outputColumns: columns as unknown as Prisma.InputJsonValue,
          refreshMode,
          intervalMinutes: refreshMode === 'interval' ? (input.intervalMinutes ?? null) : null,
          nextRunAt: refreshMode === 'interval' ? new Date() : null,
          authorityUserId: actor.userId,
          createdByType: input.createdByType ?? 'user',
          createdBy: actor.userId,
        },
      })
      await captureDashboardSourceEpoch(dashboardTransactionContext(context, tx), source)
      return source
    }
    return '$transaction' in prisma ? await prisma.$transaction(create) : await create(prisma)
  } catch (error) {
    // A duplicate name is an author mistake, not a server fault, and the
    // message has to name the collision or a caller cannot fix it.
    const code = error && typeof error === 'object' && 'code' in error
      ? (error as { code?: string }).code
      : undefined
    if (code === 'P2002') {
      throw new DashboardServiceError(
        409,
        'DASHBOARD_SOURCE_NAME_TAKEN',
        `a data source named "${input.name}" already exists`,
      )
    }
    throw error
  }
}

export const listDashboardSources = async (context: DashboardContext) => {
  await currentDashboardActor(context.prisma, context.actor, context.membership.selectedTeamId)
  const sources = await context.prisma.dashboardDataSource.findMany({
    where: dashboardSourceWhere(context),
    orderBy: { name: 'asc' },
    // credentialRef is deliberately absent from every read path.
    select: {
      id: true,
      createdBy: true,
      name: true,
      kind: true,
      origin: true,
      path: true,
      outputColumns: true,
      transform: true,
      refreshMode: true,
      intervalMinutes: true,
      lastValidatedAt: true,
      lastErrorCode: true,
      authorityUserId: true,
      accessMode: true,
      credentialMode: true,
      material: { select: { accessBasis: true } },
    },
  })
  const readable = await Promise.all(sources.map(async ({ material, createdBy, ...source }) =>
    (source.kind === 'http' ? await canAccessHttpSource(context, { ...source, createdBy })
      : await canReadDashboardSourceBasis(context, material?.accessBasis)) ? source : null))
  return readable.filter((source): source is NonNullable<typeof source> => source !== null)
}

/**
 * Fetches once and returns a bounded sample. Never persists: a preview must not
 * quietly become the current data every viewer of a dashboard sees.
 */
export const probeSource = async (
  context: DashboardContext,
  input: {
    sourceId?: string
    origin?: string
    path?: string
    queryParams?: Record<string, string | number | boolean>
    transform?: string
    outputColumns?: unknown
  },
  policy: DashboardEgressPolicy,
  credentials: CredentialStore,
): Promise<DashboardProbeResult> => {
  const { prisma } = context
  await currentDashboardActor(prisma, context.actor, context.membership.selectedTeamId)
  selectedDashboardSourceTeam(context)

  if (input.sourceId) {
    const source = await prisma.dashboardDataSource.findFirst({
      where: { ...dashboardSourceWhere(context), id: input.sourceId },
    })
    if (!source || source.kind !== 'http' || !source.origin || !source.path || !source.transform) {
      throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
    }
    await assertHttpSourceAccess(context, source)
    if ((input.origin !== undefined && input.origin !== source.origin)
      || (input.path !== undefined && input.path !== source.path)
      || (input.queryParams !== undefined && !isDeepStrictEqual(input.queryParams, source.queryParams))
      || (input.transform !== undefined && input.transform !== source.transform)
      || (input.outputColumns !== undefined
        && !isDeepStrictEqual(assertColumns(input.outputColumns), assertColumns(source.outputColumns)))) {
      throw new DashboardServiceError(409, 'SOURCE_SAVE_REQUIRED', 'Save changes before probing this source.')
    }
    const prepared = await prepareDashboardSourceAuthority(prisma, source, { reader: context.actor.sourceActor })
    const check = (tx: Prisma.TransactionClient) => consumeDashboardSourceAuthority(tx, prepared)
    await ('$transaction' in prisma ? prisma.$transaction(check) : check(prisma))
    const secret = source.credentialRef ? await credentials.resolve(source.credentialRef) : null
    if (source.credentialRef && !secret) throw new DashboardServiceError(403,
      'SOURCE_CREDENTIAL_REENTRY_REQUIRED', 'Enter the credential again before using this source.')
    await ('$transaction' in prisma ? prisma.$transaction(check) : check(prisma))
    const result = await probeDashboardSource(
      {
        origin: source.origin,
        path: source.path,
        queryParams: source.queryParams as Record<string, string> | null,
        transform: source.transform,
        columns: assertColumns(source.outputColumns),
        ...(secret && source.credentialMode
          ? {
            credential: {
              mode: source.credentialMode as 'bearer' | 'header',
              ...(source.credentialHeader ? { headerName: source.credentialHeader } : {}),
              value: secret,
            },
          }
          : {}),
      },
      policy,
    )
    await ('$transaction' in prisma ? prisma.$transaction(check) : check(prisma))
    return result
  }

  if (!input.origin || !input.transform || !input.outputColumns) {
    throw new DashboardServiceError(
      400,
      'DASHBOARD_PROBE_INCOMPLETE',
      'probing a new source needs origin, transform and outputColumns',
    )
  }
  assertTransform(input.transform)

  // A probe of an unsaved source never carries a credential: there is nowhere
  // to have stored one yet, and accepting plaintext here would be a second
  // secret path outside the encrypted store.
  return probeDashboardSource(
    {
      origin: input.origin,
      path: input.path ?? '/',
      queryParams: input.queryParams ?? null,
      transform: input.transform,
      columns: assertColumns(input.outputColumns),
    },
    policy,
  )
}

/**
 * Attaches or replaces a credential. Write-only by construction: the response
 * carries no part of the value, and the caller cannot supply a reference.
 */
export const setSourceCredential = async (
  context: DashboardContext,
  input: {
    sourceId: string
    mode: 'bearer' | 'header'
    headerName?: string
    plaintext: string
  },
  credentials: CredentialStore,
) => {
  const { prisma, actor } = context

  const source = await prisma.dashboardDataSource.findFirst({
    where: { ...dashboardSourceWhere(context), id: input.sourceId },

  })
  if (!source || source.kind !== 'http' || !source.origin || !source.path) {
    throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
  }
  await assertHttpSourceAccess(context, source, 'manage')
  if (input.mode === 'header' && !input.headerName) {
    throw new DashboardServiceError(
      400,
      'DASHBOARD_CREDENTIAL_HEADER_REQUIRED',
      'header mode needs a header name',
    )
  }
  if (!input.plaintext.trim()) {
    throw new DashboardServiceError(400, 'DASHBOARD_CREDENTIAL_EMPTY', 'the credential is empty')
  }

  await currentDashboardActor(prisma, actor, context.membership.selectedTeamId)
  const ref = await credentials.put(actor.organizationId, input.plaintext)
  try {
    const save = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM dashboard_data_sources WHERE id = ${source.id}::uuid FOR UPDATE`
      const current = await tx.dashboardDataSource.findFirst({
        where: { ...dashboardSourceWhere(context), id: source.id },
      })
      if (!current || current.updatedAt.getTime() !== source.updatedAt.getTime()) {
        throw new DashboardServiceError(409, 'SOURCE_CHANGED', 'Save the credential again for the current source.')
      }
      await assertHttpSourceAccess(dashboardTransactionContext(context, tx), current, 'manage')
      const next = await tx.dashboardDataSource.update({ where: { id: source.id }, data: {
        credentialRef: ref, credentialMode: input.mode, credentialHeader: input.headerName ?? null,
      } })
      await captureDashboardSourceEpoch(dashboardTransactionContext(context, tx), next)
    }
    await ('$transaction' in prisma ? prisma.$transaction(save) : save(prisma))
  } catch (error) {
    await credentials.delete(ref).catch(() => undefined)
    throw error
  }

  return { attached: true as const, mode: input.mode, headerName: input.headerName ?? null }
}

/**
 * Changing a credentialed source's origin revokes its secret.
 *
 * This is the control that makes "point Alice's key at my server"
 * inexpressible: the key does not follow the origin, it dies with it.
 */
export const updateSourceEndpoint = async (
  context: DashboardContext,
  input: { sourceId: string; origin?: string; path?: string },
  policy: DashboardEgressPolicy,
  credentials: CredentialStore,
) => {
  const { prisma } = context
  const source = await prisma.dashboardDataSource.findFirst({
    where: { ...dashboardSourceWhere(context), id: input.sourceId },
  })
  if (!source || source.kind !== 'http' || !source.origin || !source.path) {
    throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
  }

  await assertHttpSourceAccess(context, source, 'manage')
  const nextOrigin = input.origin ?? source.origin
  const nextPath = input.path ?? source.path
  buildSourceUrl({ origin: nextOrigin, path: nextPath }, policy)

  const changed = nextOrigin !== source.origin || nextPath !== source.path
  const save = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM dashboard_data_sources WHERE id = ${source.id}::uuid FOR UPDATE`
    const current = await tx.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } })
    if (current.updatedAt.getTime() !== source.updatedAt.getTime()) {
      throw new DashboardServiceError(409, 'SOURCE_CHANGED', 'Save the current source again.')
    }
    await assertHttpSourceAccess(dashboardTransactionContext(context, tx), current, 'manage')
    const next = await tx.dashboardDataSource.update({ where: { id: source.id }, data: {
      origin: nextOrigin, path: nextPath,
      ...(changed && source.credentialRef ? { currentAuthorityEpochId: null,
        refreshAttemptId: null, credentialRef: null, credentialMode: null, credentialHeader: null,
        refreshMode: 'manual', intervalMinutes: null, nextRunAt: null,
        lastErrorCode: 'SOURCE_CREDENTIAL_REVOKED' } : {}),
    } })
    if (!source.credentialRef) await captureDashboardSourceEpoch(dashboardTransactionContext(context, tx), next)
    return next
  }
  // Historical epochs retain encrypted custody; an endpoint edit never moves it.
  void credentials
  const saved = await ('$transaction' in prisma ? prisma.$transaction(save) : save(prisma))
  return { id: saved.id, name: saved.name, origin: saved.origin, path: saved.path,
    lastErrorCode: saved.lastErrorCode }
}

export type { PrismaClient }
