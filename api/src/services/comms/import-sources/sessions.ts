import { randomUUID } from 'node:crypto'
import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { SecretResolver, SecretStore } from '@nessie/mcp-manage'
import { CommsImportSourceFailureSchema, type AuthorizedActionContext, type CommsImportSourceFailure,
  type CommsImportSourceProvider, type CommsImportSourceSession } from '@nessie/schemas'
import { z } from 'zod'

import { CustomerImportError } from '../customer-import/errors.js'

export type ImportSourceSessionRow = {
  id: string
  organizationId: string
  teamId: string
  userId: string
  provider: string
  stateToken: string
  redirectUri: string
  status: string
  failureCode: string | null
  credentialRef: string | null
  account: Prisma.JsonValue | null
  expiresAt: Date
  createdAt: Date
}

export const IMPORT_SOURCE_SESSION_TTL_MS = 30 * 60_000

const AccountSchema = z.object({
  label: z.string().max(200).nullable(),
  dataCenter: z.string().max(16).nullable(),
}).strict()
export type ImportSourceAccount = z.infer<typeof AccountSchema>

const KIND = EPHEMERAL_TOKEN_KIND.COMMS_IMPORT_SOURCE_SESSION

const parseSessionRow = (row: {
  lookupKey: string
  organizationId: string | null
  userId: string | null
  subjectId: string | null
  payload: Prisma.JsonValue
  expiresAt: Date
  createdAt: Date
} | null): ImportSourceSessionRow | null => {
  if (!row || !row.organizationId || !row.userId || !row.payload || typeof row.payload !== 'object' || Array.isArray(row.payload)) {
    return null
  }
  const p = row.payload as Record<string, unknown>
  if (typeof p.teamId !== 'string' || typeof p.provider !== 'string' || typeof p.stateToken !== 'string'
    || typeof p.redirectUri !== 'string' || typeof p.status !== 'string') {
    return null
  }
  return {
    id: row.lookupKey,
    organizationId: row.organizationId,
    teamId: p.teamId,
    userId: row.userId,
    provider: p.provider,
    stateToken: p.stateToken,
    redirectUri: p.redirectUri,
    status: p.status,
    failureCode: typeof p.failureCode === 'string' ? p.failureCode : null,
    credentialRef: typeof p.credentialRef === 'string' ? p.credentialRef : null,
    account: (p.account as Prisma.JsonValue | undefined) ?? null,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  }
}

export const importSourceAccount = (session: Pick<ImportSourceSessionRow, 'account'>): ImportSourceAccount => {
  const parsed = AccountSchema.safeParse(session.account)
  return parsed.success ? parsed.data : { label: null, dataCenter: null }
}

export const startImportSourceSession = async (prisma: PrismaClient, input: {
  actor: AuthorizedActionContext; teamId: string; provider: CommsImportSourceProvider
  stateToken: string; redirectUri: string; now?: Date
}): Promise<ImportSourceSessionRow> => {
  const id = randomUUID()
  const expiresAt = new Date((input.now ?? new Date()).getTime() + IMPORT_SOURCE_SESSION_TTL_MS)
  const payload = {
    teamId: input.teamId,
    provider: input.provider,
    stateToken: input.stateToken,
    redirectUri: input.redirectUri,
    status: 'pending',
    failureCode: null,
    credentialRef: null,
    account: null,
  }
  const created = await prisma.ephemeralAuthToken.create({
    data: {
      kind: KIND,
      lookupKey: id,
      organizationId: input.actor.tenant.organizationId,
      userId: input.actor.actor.actorId,
      subjectId: input.stateToken,
      payload,
      expiresAt,
    },
  })
  return parseSessionRow(created)!
}

export const claimImportSourceSession = async (
  prisma: PrismaClient, input: { stateToken: string; provider: CommsImportSourceProvider; now?: Date },
): Promise<ImportSourceSessionRow | null> => {
  const now = input.now ?? new Date()
  return prisma.$transaction(async (tx) => {
    const raw = await tx.ephemeralAuthToken.findFirst({
      where: { kind: KIND, subjectId: input.stateToken },
    })
    const session = parseSessionRow(raw)
    if (!session || session.provider !== input.provider || session.expiresAt <= now) return null
    await tx.$queryRaw`SELECT lookup_key FROM ephemeral_auth_tokens WHERE kind = ${KIND} AND lookup_key = ${session.id} FOR UPDATE`
    const locked = parseSessionRow(await tx.ephemeralAuthToken.findUnique({
      where: { kind_lookupKey: { kind: KIND, lookupKey: session.id } },
    }))
    if (!locked || locked.status !== 'pending' || locked.expiresAt <= now) return null
    const nextPayload = {
      teamId: locked.teamId,
      provider: locked.provider,
      stateToken: locked.stateToken,
      redirectUri: locked.redirectUri,
      status: 'exchanging',
      failureCode: locked.failureCode,
      credentialRef: locked.credentialRef,
      account: locked.account,
    }
    await tx.ephemeralAuthToken.update({
      where: { kind_lookupKey: { kind: KIND, lookupKey: locked.id } },
      data: { payload: nextPayload as unknown as Prisma.InputJsonValue },
    })
    return locked
  })
}

const patchImportSourcePayload = async (
  prisma: PrismaClient,
  id: string,
  mutate: (current: ImportSourceSessionRow) => Record<string, unknown> | null,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT lookup_key FROM ephemeral_auth_tokens WHERE kind = ${KIND} AND lookup_key = ${id} FOR UPDATE`
    const current = parseSessionRow(await tx.ephemeralAuthToken.findUnique({
      where: { kind_lookupKey: { kind: KIND, lookupKey: id } },
    }))
    if (!current) return
    const next = mutate(current)
    if (!next) return
    await tx.ephemeralAuthToken.update({
      where: { kind_lookupKey: { kind: KIND, lookupKey: id } },
      data: { payload: next as unknown as Prisma.InputJsonValue },
    })
  })
}

export const failImportSourceSession = (
  prisma: PrismaClient, id: string, failure: CommsImportSourceFailure,
): Promise<unknown> => patchImportSourcePayload(prisma, id, (current) => ({
  teamId: current.teamId,
  provider: current.provider,
  stateToken: current.stateToken,
  redirectUri: current.redirectUri,
  status: 'failed',
  failureCode: failure,
  credentialRef: null,
  account: current.account,
}))

export const authorizeImportSourceSession = async (
  prisma: PrismaClient, secretStore: SecretStore, id: string,
  grant: { accessToken: string; account: ImportSourceAccount },
): Promise<void> => {
  const credentialRef = await secretStore.put({ accessToken: grant.accessToken })
  const account = AccountSchema.parse(grant.account)
  await patchImportSourcePayload(prisma, id, (current) => ({
    teamId: current.teamId,
    provider: current.provider,
    stateToken: current.stateToken,
    redirectUri: current.redirectUri,
    status: 'authorized',
    failureCode: current.failureCode,
    credentialRef,
    account,
  }))
}

export const loadOwnImportSourceSession = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, id: string,
): Promise<ImportSourceSessionRow | null> => {
  const { organizationId, teamId } = actor.tenant
  if (!teamId) return null
  const row = parseSessionRow(await prisma.ephemeralAuthToken.findUnique({
    where: { kind_lookupKey: { kind: KIND, lookupKey: id } },
  }))
  if (!row || row.organizationId !== organizationId || row.userId !== actor.actor.actorId || row.teamId !== teamId) {
    return null
  }
  return row
}

export const importSourceSessionView = (session: ImportSourceSessionRow, now = new Date()): CommsImportSourceSession => {
  const live = session.status === 'pending' || session.status === 'exchanging' || session.status === 'authorized'
  const failure = CommsImportSourceFailureSchema.safeParse(session.failureCode)
  return {
    id: session.id,
    provider: session.provider as CommsImportSourceProvider,
    status: live && session.expiresAt <= now ? 'expired'
      : session.status === 'exchanging' ? 'pending'
        : session.status as CommsImportSourceSession['status'],
    failure: failure.success ? failure.data : null,
    account: importSourceAccount(session).label,
  }
}

const eraseSecret = async (prisma: PrismaClient, ref: string | null): Promise<void> => {
  if (ref) await prisma.mcpOAuthSecret.deleteMany({ where: { ref } })
}

export const closeImportSourceSession = async (prisma: PrismaClient, id: string): Promise<void> => {
  let credentialRef: string | null = null
  await patchImportSourcePayload(prisma, id, (current) => {
    credentialRef = current.credentialRef
    if (!['pending', 'exchanging', 'authorized'].includes(current.status)) return null
    return {
      teamId: current.teamId,
      provider: current.provider,
      stateToken: current.stateToken,
      redirectUri: current.redirectUri,
      status: 'closed',
      failureCode: current.failureCode,
      credentialRef: null,
      account: current.account,
    }
  })
  await eraseSecret(prisma, credentialRef)
}

export const openImportSourceSession = async (deps: {
  prisma: PrismaClient; secretResolver: SecretResolver; now?: () => Date
}, actor: AuthorizedActionContext, input: {
  sessionId: string | null; provider: CommsImportSourceProvider; teamId: string
}): Promise<{ session: ImportSourceSessionRow; accessToken: string }> => {
  const refused = () => new CustomerImportError(403, 'IMPORT_REMOTE_UNAUTHORIZED', 'The sign-in has ended. Connect again.')
  const session = input.sessionId ? await loadOwnImportSourceSession(deps.prisma, actor, input.sessionId) : null
  if (!session || session.provider !== input.provider || session.teamId !== input.teamId
    || session.status !== 'authorized' || session.expiresAt <= (deps.now?.() ?? new Date()) || !session.credentialRef) {
    throw refused()
  }
  const accessToken = await deps.secretResolver.resolve(session.credentialRef)
  if (!accessToken) throw refused()
  return { session, accessToken }
}

export const sweepExpiredImportSourceSessions = async (prisma: PrismaClient, now = new Date()): Promise<number> => {
  const lapsed = await prisma.ephemeralAuthToken.findMany({
    where: { kind: KIND, expiresAt: { lte: now } },
    take: 500,
  })
  let erased = 0
  for (const raw of lapsed) {
    const session = parseSessionRow(raw)
    if (!session?.credentialRef) continue
    await patchImportSourcePayload(prisma, session.id, (current) => {
      if (current.credentialRef !== session.credentialRef) return null
      return {
        teamId: current.teamId,
        provider: current.provider,
        stateToken: current.stateToken,
        redirectUri: current.redirectUri,
        status: 'expired',
        failureCode: current.failureCode,
        credentialRef: null,
        account: current.account,
      }
    })
    await eraseSecret(prisma, session.credentialRef)
    erased += 1
  }
  await prisma.ephemeralAuthToken.deleteMany({
    where: { kind: KIND, expiresAt: { lte: new Date(now.getTime() - 24 * 3600_000) } },
  })
  return erased
}
