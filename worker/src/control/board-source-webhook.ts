import { QueueRetryAfterError } from '@nessie/runtime'
import { boardSourceResultAuthorityFor } from '@nessie/team-admin'
import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import {
  AdapterNotRegisteredError,
  type BoardSourceProvider,
  resolveBoardSourceAdapter,
} from '@nessie/board-sources'
import { AT_REST_SECRET_PURPOSE, openSecret } from '@nessie/runtime'
import {
  createInboundItemApplier,
  autoMatchItemAssignees,
  type BoardWatchEvent,
  externalTenantKeyFor,
  isBoardSourceCredentialError,
  loadBoardSourceConnectionContext,
  loadIdentityLinks,
  parseFieldMappings,
  parseStateMapping,
  removeInboundComments,
  removeInboundItems,
} from '@nessie/team-admin'

import {
  applyPageActivity,
  finishActivity,
  refreshSourceLabels,
  webhookCallbackUrl,
  type BoardSourceSyncDeps,
} from './board-source-sync.js'

import { notifyBoardWatchers } from './board-watch-notify.js'

/**
 * A vendor webhook delivery.
 *
 * The intake route does nothing but enqueue: verification happens here, with
 * the deployment secret and the source's own token hash, so a forged delivery
 * costs one queued job and never reaches a provider call. Same split the
 * communications connector uses, for the same reason.
 */

export type BoardSourceWebhookJob = {
  sourceEpochs?: Record<string, string>
  provider: BoardSourceProvider
  headers: Record<string, string>
  rawBody: string
  token?: string
}

export const processBoardSourceWebhook = async (
  deps: BoardSourceSyncDeps,
  job: BoardSourceWebhookJob,
): Promise<{ applied: number; reason?: string }> => {
  const { prisma } = deps

  let adapter
  try {
    adapter = resolveBoardSourceAdapter(job.provider)
  } catch (cause) {
    if (cause instanceof AdapterNotRegisteredError) return { applied: 0, reason: 'not_configured' }
    throw cause
  }

  const request = {
    provider: job.provider,
    headers: job.headers,
    rawBody: job.rawBody,
    ...(job.token ? { token: job.token } : {}),
  }
  const delivery = adapter.parseWebhook(request)
  const sources = await findSourcesForDelivery(prisma, job, delivery.containerKey)
  if (sources.length === 0) return { applied: 0, reason: 'no_source' }

  let applied = 0
  for (const source of sources) {
    if (!adapter.verifyWebhook(request, webhookSecrets(deps, source, job))) {
      // Not an error worth a health state: an unverifiable delivery is either a
      // forgery or a stale registration, and neither means the source is broken.
      continue
    }

    const context = await loadBoardSourceConnectionContext(
      prisma,
      source.connectionId,
      deps.encryptionSecret, { humanAuthority: deps.humanAuthority, projectId: source.projectId,
        expectedEpochId: job.sourceEpochs?.[source.id] ?? 'missing-original-epoch' })
    if (isBoardSourceCredentialError(context)) {
      if (context.error === 'AUTHORITY_UNAVAILABLE') throw new QueueRetryAfterError(
        'Current source authorization is unavailable. This delivery will retry.', 30_000)
      continue
    }

    const container = source.container as Record<string, unknown>

    // A label changed upstream: no issue did, so nothing is re-read — the
    // container is re-described and every source-owned label, on every board
    // that has one, takes the provider's name and colour.
    if (delivery.resource === 'label') {
      if (await refreshSourceLabels(deps, adapter, context, source, container)) {
        await deps.publishBoardUpdated({
          organizationId: source.organizationId,
          projectId: source.projectId,
        })
      }
      continue
    }

    // A deletion is only ever said here; polling cannot see an absence.
    const touched = await removeInboundComments(
      prisma,
      { ...source, sourceAuthority: boardSourceResultAuthorityFor(context) },
      delivery.removedCommentExternalIds ?? [],
    )

    // The delivery carries ids; the item is re-read so the mirror is written
    // from the provider's current state rather than from a payload that may
    // already be behind another change.
    const items =
      delivery.externalIds.length > 0
        ? await adapter.fetchItems(context, container, delivery.externalIds)
        : []
    // Signature grants removal authority, not freshness. Re-read first: a
    // restored live item wins over an older remove delivery. Failed reads
    // never reach mutation, and absence without explicit removal does nothing.
    const present = new Set(items.map((item) => item.externalId))
    const removed = await removeInboundItems(prisma, { ...source,
      sourceAuthority: boardSourceResultAuthorityFor(context) },
      (delivery.removedItemExternalIds ?? []).filter((id) => !present.has(id)))
    applied += removed.size
    for (const taskId of removed) touched.add(taskId)
    if (items.length === 0) {
      if (touched.size > 0) {
        await finishActivity(deps, { ...source, identityByExternalUserId: new Map() }, adapter, context, touched)
        await deps.publishBoardUpdated({
          organizationId: source.organizationId,
          projectId: source.projectId,
        })
      }
      continue
    }

    const tenant = {
      organizationId: source.organizationId,
      provider: source.provider,
      externalTenantKey: externalTenantKeyFor(source),
    }
    const applyContext = {
      id: source.id,
      organizationId: source.organizationId,
      projectId: source.projectId,
      provider: source.provider,
      stateMapping: parseStateMapping(source.stateMapping),
      fieldMappings: parseFieldMappings(source.fieldMappings),
      sourceAuthority: boardSourceResultAuthorityFor(context),
    identityByExternalUserId: await loadIdentityLinks(prisma, tenant),
    }
    // The same rule as a sync page: a reassignment upstream to somebody we can
    // recognise by email resolves on the delivery that carried it.
    await autoMatchItemAssignees(prisma, tenant, items, applyContext.identityByExternalUserId)

    const events: BoardWatchEvent[] = []
    const applyItem = createInboundItemApplier(prisma, applyContext)
    for (const item of items) {
      const outcome = await applyItem(item)
      if (outcome.applied === 'created' || outcome.applied === 'updated') {
        applied += 1
        if (outcome.changes.length > 0) {
          events.push({
            taskId: outcome.taskId,
            projectId: source.projectId,
            organizationId: source.organizationId,
            fingerprint: outcome.fingerprint,
            changes: outcome.changes,
          })
        }
      }
    }

    // The re-read issue carries its comments and files, applied whatever the
    // item's own outcome was: a `Comment` delivery changes no issue field.
    for (const taskId of await applyPageActivity(deps, applyContext, tenant, adapter, { items })) {
      touched.add(taskId)
    }
    await finishActivity(deps, applyContext, adapter, context, touched)

    // A webhook is "this one changed just now", which is the case a person asked
    // to hear about per ticket.
    await notifyBoardWatchers(prisma, events, { delivery: 'webhook' })

    if (applied > 0 || touched.size > 0) {
      await deps.publishBoardUpdated({
        organizationId: source.organizationId,
        projectId: source.projectId,
      })
    }
  }
  return { applied }
}

/**
 * What this source's deliveries are signed against.
 *
 * The signing secret is the one its own registration returned, so a deployment
 * with no app-level webhook configured still verifies — that is the point of
 * registering per source. The callback URL is rebuilt from the delivery's token
 * rather than stored, because Trello signs `body + callbackURL` and a stored
 * second spelling could drift from the URL Trello is actually calling.
 */
const webhookSecrets = (
  deps: BoardSourceSyncDeps,
  source: {
    webhookTokenHash: string | null
    webhookSecretCiphertext: string | null
    connection?: { externalTenantId: string | null }
  },
  job: BoardSourceWebhookJob,
) => ({
  ...(source.webhookTokenHash ? { tokenHash: source.webhookTokenHash } : {}),
  ...(source.connection?.externalTenantId ? { externalTenantId: source.connection.externalTenantId } : {}),
  ...(source.webhookSecretCiphertext
    ? {
      signingSecret: openSecret(
        deps.encryptionSecret,
        source.webhookSecretCiphertext,
        AT_REST_SECRET_PURPOSE.boardSourceWebhook,
      ),
    }
    : {}),
  ...(deps.publicApiUrl && job.token
    ? { callbackUrl: webhookCallbackUrl(deps.publicApiUrl, job.provider, job.token) }
    : {}),
})

/**
 * Which sources a delivery belongs to. A callback token hash narrows directly
 * to the registered source; otherwise container key narrows to sources reading
 * that container, and signature verification decides.
 */
const findSourcesForDelivery = async (
  prisma: PrismaClient,
  job: BoardSourceWebhookJob,
  containerKey: string | null,
) => {
  const tokenHash = job.token
    ? createHash('sha256').update(job.token).digest('hex')
    : null
  return prisma.boardSource.findMany({
    where: {
      provider: job.provider,
      healthState: { not: 'paused' },
      ...(tokenHash ? { webhookTokenHash: tokenHash } : {}),
      ...(containerKey ? { containerKey } : {}),
    },
    include: { connection: { select: { externalTenantId: true } } },
    take: 20,
  })
}
