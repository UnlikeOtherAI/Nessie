import { Prisma, type PrismaClient } from '@prisma/client'
import { MetaGraphError, type MetaGraphClient, type MetaPage, type MetaProvider } from '@nessie/comms-meta'
import { enqueueQueueJob } from '@nessie/db'
import {
  AT_REST_SECRET_PURPOSE,
  openSecret,
  sealSecret,
  toEncryptionKeyRing,
  type EncryptionKeyRingInput,
} from '@nessie/runtime'
import {
  COMMS_META_HISTORY_TOPIC,
  type CommsMetaUnavailableReason,
} from '@nessie/schemas'
import { z } from 'zod'

import { claimCommsEndpointHealth, lockCommsMetaConnection } from './comms-meta-health.js'

/*
 * Connecting a Facebook Page and its Instagram account as Clients channels
 * (docs/plans/2026-09-28-comms/meta-channels.md §7). The callback seals what
 * Facebook returned into the connect session; completing it turns the chosen
 * accounts into endpoints that share one sealed Page token.
 */

export class CommsMetaConnectionError extends Error {
  constructor(
    readonly code:
      | 'NOT_FOUND' | 'SESSION_NOT_READY' | 'NOTHING_SELECTED' | 'PAGE_NOT_DISCOVERED'
      | 'ACCOUNT_UNAVAILABLE' | 'ACCOUNT_CONNECTED_ELSEWHERE' | 'PROVIDER_UNSUPPORTED'
      | 'CONNECTION_NOT_ACTIVE' | 'ENDPOINT_DISCONNECTED',
    readonly status: number,
    message: string,
    /** For `ACCOUNT_CONNECTED_ELSEWHERE`: which accounts, so the form marks each. */
    readonly accounts: Array<{ pageId: string; provider: MetaProvider }> = [],
  ) {
    super(message)
    this.name = 'CommsMetaConnectionError'
  }
}

const DiscoverySchema = z.object({
  pages: z.array(z.object({
    pageId: z.string(),
    name: z.string(),
    username: z.string().nullable(),
    accessToken: z.string(),
    tasks: z.array(z.string()),
    instagram: z.object({
      accountId: z.string(), username: z.string(), name: z.string().nullable(),
    }).nullable(),
  })),
  grantedScopes: z.array(z.string()),
})

/** What Facebook returned to the callback, Page tokens included. Never leaves the server. */
export type CommsMetaDiscovery = { pages: MetaPage[]; grantedScopes: string[] }

export const sealCommsMetaDiscovery = (
  encryption: EncryptionKeyRingInput,
  discovery: CommsMetaDiscovery,
): { ciphertext: string; keyVersion: string } => ({
  ciphertext: sealSecret(
    encryption, JSON.stringify(discovery), AT_REST_SECRET_PURPOSE.commsMetaDiscovery,
  ),
  keyVersion: toEncryptionKeyRing(encryption).activeVersion,
})

/** The sealed discovery, or null when it is absent or unreadable. */
export const openCommsMetaDiscovery = (
  encryption: EncryptionKeyRingInput,
  ciphertext: string | null,
): CommsMetaDiscovery | null => {
  if (!ciphertext) return null
  try {
    const parsed = DiscoverySchema.safeParse(JSON.parse(
      openSecret(encryption, ciphertext, AT_REST_SECRET_PURPOSE.commsMetaDiscovery),
    ))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export type CommsMetaAccountAvailability = {
  available: boolean
  reason: CommsMetaUnavailableReason | null
  /** This organisation's endpoint for the account, when it is already a channel here. */
  endpointId: string | null
}

export type CommsMetaPageAvailability = {
  page: MetaPage
  facebook: CommsMetaAccountAvailability
  instagram: CommsMetaAccountAvailability | null
}

const MESSAGING_TASK = 'MESSAGING'
const PAGE_MESSAGING = 'pages_messaging'
const INSTAGRAM_MESSAGING = 'instagram_manage_messages'

/**
 * Whether each discovered account may become a channel here: its Page grants
 * the Messaging task, the person granted the messaging permissions, and no
 * other organisation holds it as a live channel.
 */
export const commsMetaAccountAvailability = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; discovery: CommsMetaDiscovery },
): Promise<CommsMetaPageAvailability[]> => {
  const { pages, grantedScopes } = input.discovery
  const keys = pages.flatMap((page) => [
    { provider: 'facebook' as const, externalAccountId: page.pageId },
    ...(page.instagram
      ? [{ provider: 'instagram' as const, externalAccountId: page.instagram.accountId }] : []),
  ])
  const endpoints = keys.length === 0 ? [] : await prisma.commsEndpoint.findMany({
    where: { OR: keys },
    select: { id: true, organizationId: true, teamId: true, provider: true, externalAccountId: true, status: true },
  })
  const connections = await prisma.commsMetaPageConnection.findMany({
    where: { organizationId: input.organizationId, pageId: { in: pages.map(page => page.pageId) } },
    select: { pageId: true, teamId: true },
  })
  const account = (provider: MetaProvider, externalAccountId: string, scopes: string[], tasks: string[]) => {
    const matching = endpoints.filter((endpoint) =>
      endpoint.provider === provider && endpoint.externalAccountId === externalAccountId)
    const here = matching.find((endpoint) => endpoint.organizationId === input.organizationId
      && endpoint.teamId === input.teamId)
    const page = pages.find(page => provider === 'facebook' ? page.pageId === externalAccountId
      : page.instagram?.accountId === externalAccountId)
    const elsewhere = matching.some((endpoint) =>
      endpoint.organizationId === input.organizationId ? endpoint.teamId !== input.teamId
        : endpoint.status !== 'disconnected')
      || connections.some(connection => connection.pageId === page?.pageId && connection.teamId !== input.teamId)
    const reason: CommsMetaUnavailableReason | null =
      !scopes.every((scope) => grantedScopes.includes(scope)) ? 'missing_permission'
        : !tasks.includes(MESSAGING_TASK) ? 'missing_page_task'
          : elsewhere ? 'connected_elsewhere' : null
    return { available: reason === null, reason, endpointId: here?.id ?? null }
  }
  return pages.map((page) => ({
    page,
    facebook: account('facebook', page.pageId, [PAGE_MESSAGING], page.tasks),
    instagram: page.instagram
      ? account('instagram', page.instagram.accountId, [PAGE_MESSAGING, INSTAGRAM_MESSAGING], page.tasks)
      : null,
  }))
}

type Selection = { pageId: string; facebook: boolean; instagram: boolean }
type ChosenPage = { page: MetaPage; providers: MetaProvider[] }

const choosePages = (
  availability: CommsMetaPageAvailability[],
  selections: readonly Selection[],
): ChosenPage[] => {
  const merged = new Map<string, Selection>()
  for (const selection of selections) {
    const previous = merged.get(selection.pageId)
    merged.set(selection.pageId, {
      pageId: selection.pageId,
      facebook: selection.facebook || (previous?.facebook ?? false),
      instagram: selection.instagram || (previous?.instagram ?? false),
    })
  }
  const chosen: ChosenPage[] = []
  const elsewhere: Array<{ pageId: string; provider: MetaProvider }> = []
  for (const selection of merged.values()) {
    const found = availability.find((entry) => entry.page.pageId === selection.pageId)
    if (!found) {
      throw new CommsMetaConnectionError('PAGE_NOT_DISCOVERED', 409, 'That Page was not part of this sign-in')
    }
    const providers: MetaProvider[] = []
    for (const provider of ['facebook', 'instagram'] as const) {
      if (!selection[provider]) continue
      const account = found[provider]
      if (!account) {
        throw new CommsMetaConnectionError('ACCOUNT_UNAVAILABLE', 409, 'No Instagram account is linked to that Page')
      }
      if (account.reason === 'connected_elsewhere') elsewhere.push({ pageId: selection.pageId, provider })
      else if (!account.available) {
        throw new CommsMetaConnectionError('ACCOUNT_UNAVAILABLE', 409, 'That account cannot be connected')
      }
      providers.push(provider)
    }
    if (providers.length > 0) chosen.push({ page: found.page, providers })
  }
  if (elsewhere.length > 0) {
    throw new CommsMetaConnectionError(
      'ACCOUNT_CONNECTED_ELSEWHERE', 409, 'An account is already connected to another workspace', elsewhere,
    )
  }
  if (chosen.length === 0) {
    throw new CommsMetaConnectionError('NOTHING_SELECTED', 400, 'Choose at least one account')
  }
  return chosen.sort((left, right) => left.page.pageId.localeCompare(right.page.pageId))
}

const endpointFacts = (page: MetaPage, provider: MetaProvider) => provider === 'facebook'
  ? {
    externalAccountId: page.pageId,
    label: page.name,
    address: `facebook.com/${page.username ?? page.pageId}`,
  }
  : {
    externalAccountId: page.instagram!.accountId,
    label: page.instagram!.name ?? `@${page.instagram!.username}`,
    address: `@${page.instagram!.username}`,
  }

type CompleteInput = {
  organizationId: string
  sessionId: string
  actorUserId: string
  teamId: string
  selections: readonly Selection[]
  repliesEnabled: boolean
  now?: Date
}

type CreatedEndpoint = {
  id: string; provider: MetaProvider; label: string; pageId: string; connectionId: string
}

const writeConnection = async (
  tx: Prisma.TransactionClient,
  input: CompleteInput & { now: Date },
  chosen: ChosenPage,
  deps: { encryptionSecret: EncryptionKeyRingInput; grantedScopes: string[] },
): Promise<CreatedEndpoint[]> => {
  const { page } = chosen
  const encryptionSecret = deps.encryptionSecret
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`comms-meta-page:${page.pageId}`}))`
  const known = await tx.commsMetaPageConnection.findUnique({
    where: { organizationId_pageId: { organizationId: input.organizationId, pageId: page.pageId } },
    select: { id: true },
  })
  if (known) await lockCommsMetaConnection(tx, known.id)
  // The Page lock serializes creation; the connection lock fences reconnects.
  // Check the entire shared token owner, including disconnected paired endpoints.
  const current = known ? await tx.commsMetaPageConnection.findUniqueOrThrow({ where: { id: known.id },
    select: { teamId: true } }) : null
  const foreignEndpoint = await tx.commsEndpoint.findFirst({ where: {
    organizationId: input.organizationId, teamId: { not: input.teamId }, OR: [
      ...(known ? [{ metaPageConnectionId: known.id }] : []),
      { provider: 'facebook', externalAccountId: page.pageId },
      ...(page.instagram ? [{ provider: 'instagram' as const, externalAccountId: page.instagram.accountId }] : []),
    ],
  }, select: { id: true } })
  if ((current && current.teamId !== input.teamId) || foreignEndpoint) {
    throw new CommsMetaConnectionError('ACCOUNT_CONNECTED_ELSEWHERE', 409,
      'An account is already connected to another workspace',
      chosen.providers.map(provider => ({ pageId: page.pageId, provider })))
  }
  const facts = {
    pageName: page.name,
    pageUsername: page.username,
    instagramAccountId: page.instagram?.accountId ?? null,
    instagramUsername: page.instagram?.username ?? null,
    status: 'active' as const,
    statusReason: null,
    grantedScopes: deps.grantedScopes,
    pageTasks: page.tasks,
    connectedByUserId: input.actorUserId,
  }
  const connection = await tx.commsMetaPageConnection.upsert({
    where: { organizationId_pageId: { organizationId: input.organizationId, pageId: page.pageId } },
    create: {
      organizationId: input.organizationId, teamId: input.teamId, pageId: page.pageId, ...facts,
    },
    update: facts,
  })
  const sealed = {
    pageTokenCiphertext: sealSecret(
      encryptionSecret, page.accessToken, AT_REST_SECRET_PURPOSE.commsMetaCredential,
    ),
    keyVersion: toEncryptionKeyRing(encryptionSecret).activeVersion,
  }
  await tx.commsMetaPageCredential.upsert({
    where: { connectionId: connection.id },
    create: { connectionId: connection.id, ...sealed },
    update: sealed,
  })
  const created: CreatedEndpoint[] = []
  for (const provider of chosen.providers) {
    created.push(await writeEndpoint(tx, input, { connectionId: connection.id, page, provider }))
  }
  return created
}

const writeEndpoint = async (
  tx: Prisma.TransactionClient,
  input: CompleteInput & { now: Date },
  target: { connectionId: string; page: MetaPage; provider: MetaProvider },
): Promise<CreatedEndpoint> => {
  const facts = endpointFacts(target.page, target.provider)
  const status = input.repliesEnabled ? 'active' as const : 'read_only' as const
  const existing = await tx.commsEndpoint.findUnique({
    where: { organizationId_provider_externalAccountId: {
      organizationId: input.organizationId,
      provider: target.provider,
      externalAccountId: facts.externalAccountId,
    } },
    select: { id: true, teamId: true, status: true, monitorUserId: true },
  })
  if (existing && existing.teamId !== input.teamId) {
    throw new CommsMetaConnectionError('ACCOUNT_CONNECTED_ELSEWHERE', 409,
      'An account is already connected to another workspace')
  }
  const activated = status === 'active' && existing?.status !== 'active'
  const shared = {
    label: facts.label,
    address: facts.address,
    status,
    metaPageConnectionId: target.connectionId,
    historyCompleteAt: input.now,
    syncHealthCode: 'not_synced' as const,
    lastSyncError: null,
    ...(activated
      ? { senderActivatedAt: input.now, senderActivatedByUserId: input.actorUserId } : {}),
  }
  const endpoint = existing
    ? await tx.commsEndpoint.update({
      where: { id: existing.id },
      data: { ...shared, monitorUserId: existing.monitorUserId ?? input.actorUserId },
    })
    : await tx.commsEndpoint.create({ data: {
      organizationId: input.organizationId,
      teamId: input.teamId,
      provider: target.provider,
      externalAccountId: facts.externalAccountId,
      monitorUserId: input.actorUserId,
      ...shared,
    } })
  await tx.commsEndpointGrant.upsert({
    where: { endpointId_userId: { endpointId: endpoint.id, userId: input.actorUserId } },
    create: {
      endpointId: endpoint.id, userId: input.actorUserId, role: 'manager',
      grantedByUserId: input.actorUserId,
    },
    update: { role: 'manager', grantedByUserId: input.actorUserId },
  })
  if (existing) {
    await tx.commsConversation.updateMany({
      where: { streams: { some: { stream: { endpointId: endpoint.id } } } },
      data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
    })
  }
  await tx.commsActivity.create({ data: {
    organizationId: input.organizationId,
    endpointId: endpoint.id,
    actorUserId: input.actorUserId,
    kind: 'endpoint_enrolled',
    detail: { provider: target.provider, metaPageConnectionId: target.connectionId,
      reconnected: existing !== null },
  } })
  if (activated) {
    await tx.commsActivity.create({ data: {
      organizationId: input.organizationId,
      endpointId: endpoint.id,
      actorUserId: input.actorUserId,
      kind: 'sender_activated',
      detail: { provider: target.provider },
    } })
  }
  return {
    id: endpoint.id,
    provider: target.provider,
    label: endpoint.label,
    pageId: target.page.pageId,
    connectionId: target.connectionId,
  }
}

const SINGLE_OWNER_INDEX = 'comms_endpoints_meta_single_owner'

/** The database refused a second live owner of one Page or Instagram account. */
export const isCommsMetaSingleOwnerViolation = (error: unknown): boolean => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return false
  const target = error.meta?.target
  const named = Array.isArray(target) ? target.join(',') : String(target ?? '')
  return named.includes(SINGLE_OWNER_INDEX) || error.message.includes(SINGLE_OWNER_INDEX)
    || (named.includes('provider') && named.includes('external_account_id') && !named.includes('organization_id'))
}

/** Subscribe each Page and start its import; a failure leaves the channel connected with a remedy. */
const subscribeChosenPages = async (
  prisma: PrismaClient,
  chosen: ChosenPage[],
  endpoints: CreatedEndpoint[],
  deps: { client: MetaGraphClient; sessionId: string; now: Date },
): Promise<void> => {
  for (const { page } of chosen) {
    const pageEndpoints = endpoints.filter((endpoint) => endpoint.pageId === page.pageId)
    try {
      await deps.client.subscribePage({ pageId: page.pageId, pageToken: page.accessToken })
    } catch (error) {
      const next = error instanceof MetaGraphError && error.code === 'NEEDS_REAUTHORIZATION'
        ? 'provider_needs_reauthorization' as const : 'temporarily_unavailable' as const
      for (const endpoint of pageEndpoints) {
        await claimCommsEndpointHealth(prisma, { endpointId: endpoint.id, next })
      }
      continue
    }
    await prisma.commsMetaPageConnection.updateMany({
      where: { id: { in: [...new Set(pageEndpoints.map((row) => row.connectionId))] } },
      data: { subscribedAt: deps.now },
    })
    for (const endpoint of pageEndpoints) {
      await claimCommsEndpointHealth(prisma, { endpointId: endpoint.id, next: 'catching_up' })
      await enqueueQueueJob(prisma, {
        topic: COMMS_META_HISTORY_TOPIC,
        payload: { endpointId: endpoint.id },
        idempotencyKey: `comms-meta-history:${endpoint.id}:${deps.sessionId}`,
      })
    }
  }
}

/**
 * Turn the accounts a person chose into channels. Validation reads first;
 * then one transaction claims the session (`authorized` → `completed`, by its
 * owner, unexpired), upserts each Page's connection, sealed credential and
 * endpoints with a manager grant for the person, and records the activities.
 * A refusal rolls the claim back with everything else, so the person can
 * change the selection and try again. After commit each Page is subscribed.
 */
export const completeCommsMetaConnect = async (
  prisma: PrismaClient,
  input: CompleteInput,
  deps: { encryptionSecret: EncryptionKeyRingInput; client: MetaGraphClient },
): Promise<{ endpoints: Array<{ id: string; provider: MetaProvider; label: string }> }> => {
  const now = input.now ?? new Date()
  const session = await prisma.commsMetaConnectSession.findFirst({
    where: { id: input.sessionId, organizationId: input.organizationId,
      userId: input.actorUserId, teamId: input.teamId },
  })
  if (!session) throw new CommsMetaConnectionError('NOT_FOUND', 404, 'Connect session not found')
  const discovery = session.status === 'authorized' && session.expiresAt > now
    ? openCommsMetaDiscovery(deps.encryptionSecret, session.discoveryCiphertext) : null
  if (!discovery) {
    throw new CommsMetaConnectionError('SESSION_NOT_READY', 409, 'This connect attempt cannot be completed')
  }
  const availability = await commsMetaAccountAvailability(prisma, {
    organizationId: input.organizationId, teamId: input.teamId, discovery,
  })
  const chosen = choosePages(availability, input.selections)
  let endpoints: CreatedEndpoint[]
  try {
    endpoints = await prisma.$transaction(async (tx) => {
      const claimed = await tx.commsMetaConnectSession.updateMany({
        where: {
          id: input.sessionId, organizationId: input.organizationId, userId: input.actorUserId, teamId: input.teamId,
          status: 'authorized', expiresAt: { gt: now },
        },
        data: { status: 'completed', discoveryCiphertext: null },
      })
      if (claimed.count !== 1) {
        throw new CommsMetaConnectionError('SESSION_NOT_READY', 409, 'This connect attempt cannot be completed')
      }
      const written: CreatedEndpoint[] = []
      for (const page of chosen) {
        written.push(...await writeConnection(tx, { ...input, now }, page, {
          encryptionSecret: deps.encryptionSecret, grantedScopes: discovery.grantedScopes,
        }))
      }
      return written
    })
  } catch (error) {
    if (!isCommsMetaSingleOwnerViolation(error)) throw error
    // Another organisation connected an account between the read above and
    // this write; the partial unique index refused it. Name which.
    const current = await commsMetaAccountAvailability(prisma, {
      organizationId: input.organizationId, teamId: input.teamId, discovery,
    })
    throw new CommsMetaConnectionError(
      'ACCOUNT_CONNECTED_ELSEWHERE', 409, 'An account is already connected to another workspace',
      chosen.flatMap(({ page, providers }) => providers.filter((provider) =>
        current.find((entry) => entry.page.pageId === page.pageId)?.[provider]?.reason
          === 'connected_elsewhere').map((provider) => ({ pageId: page.pageId, provider }))),
    )
  }
  await subscribeChosenPages(prisma, chosen, endpoints, {
    client: deps.client, sessionId: input.sessionId, now,
  })
  return { endpoints: endpoints.map(({ id, provider, label }) => ({ id, provider, label })) }
}
