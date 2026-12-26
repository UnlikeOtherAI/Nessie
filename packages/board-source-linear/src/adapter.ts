import { buildOAuthMethod, LINEAR_API_KEY_FORM, verifyLinearApiKey, type LinearAdapterConfig } from './authentication.js'
export type { LinearAdapterConfig } from './authentication.js'
import { withLinearAuthority } from './graphql.js'
import {
  type AssetStream,
  type BoardSourceAdapter,
  type ConnectionContext,
  type ContainerDescriptor,
  type NormalisedComment,
  type NormalisedItem,
  type OutboundChange,
  type RemoteItemQuery,
  type SyncCheckpoint,
  type SyncPage,
  SourceAuthError,
  SourceHttpError,
  SourceRejectedError,
  type WebhookDelivery,
  type WebhookRegistration,
  type WebhookRequest,
  type WebhookSecrets,
  hmacHex,
  secureEquals,
  sourceFetchStream,
} from '@nessie/board-sources'

import {
  LINEAR_ALLOWED_HOSTS,
  linearGraphQl,
} from './graphql.js'
import { fetchCommentsLane, fetchIssuesLane, type LinearGraphQl } from './lanes.js'
import {
  LINEAR_ASSET_HOSTS,
  type LinearComment,
  type LinearIssue,
  normaliseLinearComment,
  normaliseLinearIssue,
} from './normalise.js'
import { parseLinearWebhook } from './webhook-parse.js'
import { uploadLinearAsset } from './upload.js'
import { describeLinearTeam } from './describe.js'
import {
  COMMENT_CREATE_MUTATION,
  COMMENT_DELETE_MUTATION,
  COMMENT_UPDATE_MUTATION,
  ISSUES_BY_ID_QUERY,
  ISSUE_SEARCH_QUERY,
  ISSUE_UPDATE_MUTATION,
  TEAMS_QUERY,
  WEBHOOK_CREATE_MUTATION,
  WEBHOOK_DELETE_MUTATION,
} from './queries.js'

/**
 * Linear as a board source.
 *
 * Deliberately the vendor's own GraphQL API rather than the curated Linear MCP
 * server: an MCP OAuth token is resource-bound to `mcp.linear.app` (RFC 8707)
 * and is not accepted by `api.linear.app`, and MCP has no cursors and no
 * webhooks. The MCP connector keeps its own job — an agent talking to Linear in
 * a run — and this keeps a board fresh. Design §5.2.
 */
export const createLinearAdapter = (config: LinearAdapterConfig): BoardSourceAdapter => {
  const gql: LinearGraphQl = config.graphQl ?? linearGraphQl
  return {
    provider: 'linear',
    uploadAsset: (ctx, asset) => uploadLinearAsset(gql, ctx, asset),

    // Webhooks are the fast path; this is the floor, so a missed delivery costs
    // freshness rather than correctness.
    incrementalPollingIntervalMs: 5 * 60 * 1000,

    allowedHosts: LINEAR_ALLOWED_HOSTS,

    assetHosts: LINEAR_ASSET_HOSTS,

    auth: {
      ...buildOAuthMethod(config),

      apiKey: {
        form: LINEAR_API_KEY_FORM,
        verify: verifyLinearApiKey,
      },
    },

    listContainers: async (ctx: ConnectionContext): Promise<ContainerDescriptor[]> => {
      const containers: ContainerDescriptor[] = []
      let after: string | undefined
      do {
        const page = await withLinearAuthority(gql, ctx)<{
          teams: {
            nodes: { id: string; key: string; name: string }[]
            pageInfo: { hasNextPage: boolean; endCursor: string | null }
          }
        }>(ctx.credential.accessToken, TEAMS_QUERY, after ? { after } : {})
        for (const team of page.teams.nodes) {
          containers.push({
            key: team.id,
            container: { teamId: team.id, teamKey: team.key },
            label: team.name,
            hint: team.key,
          })
        }
        after = page.teams.pageInfo.hasNextPage
          ? page.teams.pageInfo.endCursor ?? undefined
          : undefined
      } while (after)
      return containers
    },

    describeContainer: (ctx, container) => describeLinearTeam(gql, ctx, container),

    /**
     * Two lanes over one checkpoint. Lane `items` pages issues exactly as it
     * always did; when it runs out it hands over to lane `comments`, which pages
     * the team's comments flat on their own clock and, on its last page, hands
     * back. The worker loops until `hasMore` is false and persists the
     * checkpoint after every page, so it needs to know nothing about lanes.
     */
    fetchPage: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      checkpoint: SyncCheckpoint,
      options: { syncWindowDays: number },
    ): Promise<SyncPage> =>
      checkpoint.lane === 'comments'
        ? fetchCommentsLane(gql, ctx, container, checkpoint)
        : fetchIssuesLane(gql, ctx, container, checkpoint, options),

    fetchItems: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      externalIds: string[],
    ): Promise<NormalisedItem[]> => {
      if (externalIds.length === 0) return []
      const data = await withLinearAuthority(gql, ctx)<{ issues: { nodes: LinearIssue[] } }>(
        ctx.credential.accessToken,
        ISSUES_BY_ID_QUERY,
        { ids: externalIds.slice(0, 100), teamId: String(container.teamId ?? '') },
        { signal: ctx.signal },
      )
      return data.issues.nodes.map(normaliseLinearIssue)
    },

    searchItems: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      query: RemoteItemQuery,
    ): Promise<NormalisedItem[]> => {
      const teamId = String(container.teamId ?? '')
      const data = await withLinearAuthority(gql, ctx)<{ searchIssues: { nodes: LinearIssue[] } }>(
        ctx.credential.accessToken,
        ISSUE_SEARCH_QUERY,
        { term: query.text, teamId, first: Math.min(query.limit, 50) },
      )
      return data.searchIssues.nodes.map(normaliseLinearIssue)
    },

    /**
     * Ask Linear to call this deployment when the team's issues change.
     *
     * An app-level webhook is the other way in, but it exists only where the
     * deployment registered an OAuth app *and* configured one on it — which no
     * install gets for free, and none at all gets for a pasted API key. So the
     * source registers its own, and the deployment needs nothing configured to
     * have a board that updates in seconds instead of five minutes.
     *
     * Linear only lets a workspace admin (or an OAuth grant carrying `admin`,
     * which this adapter's `read,write` does not ask for) manage webhooks. That
     * refusal is the expected answer for an ordinary member's key, not a fault,
     * so it returns null and the declared poll stays the story.
     */
    ensureWebhook: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      callback: { url: string },
    ): Promise<WebhookRegistration | null> => {
      let data: { webhookCreate: { success: boolean; webhook: LinearWebhook | null } }
      try {
        data = await withLinearAuthority(gql, ctx)(ctx.credential.accessToken, WEBHOOK_CREATE_MUTATION, {
          input: buildWebhookCreateInput(container, callback),
        })
      } catch (cause) {
        if (isWebhookRegistrationRefused(cause)) return null
        throw cause
      }
      const webhook = data.webhookCreate.webhook
      if (!data.webhookCreate.success || !webhook) return null
      return {
        externalId: webhook.id,
        // Linear webhooks do not expire; a disabled one is the workspace's own
        // decision, and re-creating it behind their back would be wrong.
        expiresAt: null,
        // Handed over exactly once. Nothing reads it back, so a caller that does
        // not persist it has silently downgraded itself to polling.
        ...(webhook.secret ? { signingSecret: webhook.secret } : {}),
      }
    },

    removeWebhook: async (
      ctx: ConnectionContext,
      _container: Record<string, unknown>,
      externalId: string,
    ): Promise<void> => {
      await withLinearAuthority(gql, ctx)(ctx.credential.accessToken, WEBHOOK_DELETE_MUTATION, {
        id: externalId,
      })
    },

    verifyWebhook: (request: WebhookRequest, secrets: WebhookSecrets): boolean => {
      const signature = request.headers['linear-signature']
      const secret = secrets.signingSecret ?? config.webhookSecret
      if (!signature || !secret) return false
      if (!secureEquals(signature, hmacHex('sha256', secret, request.rawBody))) return false

      // Replay window and tenant scoping: Linear stamps the payload with a
      // numeric timestamp and organizationId. Fail closed if timestamp is
      // absent/non-numeric or out of window, and when falling back to the
      // app-level webhook secret require the payload organizationId to match
      // this connection's externalTenantId.
      try {
        const parsed = JSON.parse(request.rawBody) as {
          webhookTimestamp?: unknown
          organizationId?: unknown
        }
        if (typeof parsed.webhookTimestamp !== 'number' || !Number.isFinite(parsed.webhookTimestamp)) {
          return false
        }
        if (Math.abs(Date.now() - parsed.webhookTimestamp) > 60_000) {
          return false
        }
        if (!secrets.signingSecret && secrets.externalTenantId) {
          if (typeof parsed.organizationId !== 'string' || parsed.organizationId !== secrets.externalTenantId) {
            return false
          }
        }
        return true
      } catch {
        return false
      }
    },

    parseWebhook: (request: WebhookRequest): WebhookDelivery => parseLinearWebhook(request),

    applyChange: async (
      ctx: ConnectionContext,
      _container: Record<string, unknown>,
      item: { externalId: string; externalKey: string },
      change: OutboundChange,
      options?: { beforeEffect?: () => Promise<void> },
    ): Promise<NormalisedItem> => {
      const input: Record<string, unknown> = {}
      if (change.stateId !== undefined) input.stateId = change.stateId
      if (change.title !== undefined) input.title = change.title
      if (change.description !== undefined) input.description = change.description
      if (change.assigneeExternalUserId !== undefined) {
        input.assigneeId = change.assigneeExternalUserId
      }
      if (change.dueDate !== undefined) input.dueDate = change.dueDate
      if (change.priority !== undefined) {
        input.priority = LINEAR_PRIORITY_NUMBERS[change.priority ?? 'none'] ?? 0
      }
      if (change.fields?.estimate !== undefined) input.estimate = change.fields.estimate
      if (change.labelIds !== undefined) input.labelIds = change.labelIds

      if (Object.keys(input).length === 0) {
        throw new SourceRejectedError('NOTHING_TO_APPLY', 'No mapped field changed')
      }

      await options?.beforeEffect?.()
      const data = await withLinearAuthority(gql, ctx)<{
        issueUpdate: { success: boolean; issue: LinearIssue | null }
      }>(ctx.credential.accessToken, ISSUE_UPDATE_MUTATION, { id: item.externalId, input }, { signal: ctx.signal })

      if (!data.issueUpdate.success || !data.issueUpdate.issue) {
        throw new SourceRejectedError(
          'LINEAR_UPDATE_REFUSED',
          `Linear refused the change to ${item.externalKey}`,
        )
      }
      return normaliseLinearIssue(data.issueUpdate.issue)
    },

    /**
     * Linear's uploads are private and read with the same credential the API
     * takes, as the `authorization` header. Streamed, never buffered, under the
     * envelope's 25 MiB cap; a 404 is "gone upstream", which is a different
     * answer from a failure and is reported as one.
     */
    fetchAsset: async (ctx: ConnectionContext, asset: { url: string }): Promise<AssetStream | null> => {
      try {
        const response = await sourceFetchStream({
          assertCurrent: ctx.assertCurrent, signal: ctx.signal,
          url: asset.url,
          allowedHosts: LINEAR_ASSET_HOSTS,
          headers: { authorization: ctx.credential.accessToken },
        })
        return {
          stream: response.stream,
          contentType: response.contentType,
          sizeBytes: response.sizeBytes,
        }
      } catch (cause) {
        if (cause instanceof SourceHttpError && cause.status === 404) return null
        throw cause
      }
    },

    createComment: async (
      ctx: ConnectionContext,
      _container: Record<string, unknown>,
      item: { externalId: string; externalKey: string },
      body: string,
      options?: { beforeEffect?: () => Promise<void> },
    ): Promise<NormalisedComment> => {
      await options?.beforeEffect?.()
      const data = await withLinearAuthority(gql, ctx)<{
        commentCreate: { success: boolean; comment: LinearComment | null }
      }>(ctx.credential.accessToken, COMMENT_CREATE_MUTATION, {
        input: { issueId: item.externalId, body },
      })
      if (!data.commentCreate.success || !data.commentCreate.comment) {
        throw new SourceRejectedError(
          'LINEAR_COMMENT_REFUSED',
          `Linear refused the comment on ${item.externalKey}`,
        )
      }
      return normaliseLinearComment(data.commentCreate.comment, item.externalId)
    },

    updateComment: async (
      ctx: ConnectionContext,
      _container: Record<string, unknown>,
      comment: { externalId: string },
      body: string,
    ): Promise<NormalisedComment> => {
      const data = await withLinearAuthority(gql, ctx)<{
        commentUpdate: { success: boolean; comment: LinearComment | null }
      }>(ctx.credential.accessToken, COMMENT_UPDATE_MUTATION, {
        id: comment.externalId,
        input: { body },
      })
      if (!data.commentUpdate.success || !data.commentUpdate.comment) {
        throw new SourceRejectedError('LINEAR_COMMENT_REFUSED', 'Linear refused the comment edit')
      }
      return normaliseLinearComment(data.commentUpdate.comment)
    },

    deleteComment: async (
      ctx: ConnectionContext,
      _container: Record<string, unknown>,
      comment: { externalId: string },
    ): Promise<void> => {
      const data = await withLinearAuthority(gql, ctx)<{ commentDelete: { success: boolean } }>(
        ctx.credential.accessToken,
        COMMENT_DELETE_MUTATION,
        { id: comment.externalId },
      )
      if (!data.commentDelete.success) {
        throw new SourceRejectedError('LINEAR_COMMENT_REFUSED', 'Linear refused the comment deletion')
      }
    },
  }
}

type LinearWebhook = { id: string; enabled: boolean; secret?: string | null }

/**
 * What `webhookCreate` is asked for: this team's issues, their comments and
 * their labels, at this URL.
 *
 * `Comment` because the mirror now carries comments (and a deletion only ever
 * arrives this way — polling cannot see an absence); `IssueLabel` because a
 * rename or recolour upstream changes no issue, so without it a pill would
 * keep its old colour until the next describe.
 */
export const buildWebhookCreateInput = (
  container: Record<string, unknown>,
  callback: { url: string },
): Record<string, unknown> => ({
  url: callback.url,
  teamId: String(container.teamId ?? ''),
  resourceTypes: ['Issue', 'Comment', 'IssueLabel'],
  enabled: true,
  label: 'Nessie board source',
})

/**
 * Whether Linear said no, as opposed to something breaking on the way there.
 *
 * Only a workspace admin may manage webhooks, so an ordinary member's key being
 * refused is the *common* case, not a fault — marking the source
 * `misconfigured` for it would alert every such install about a board that is
 * syncing perfectly well on its five-minute poll. A refusal arrives either
 * inside a 200 (Linear's GraphQL errors, which `linearGraphQl` raises as
 * `SourceHttpError`) or as a 401/403; anything else — a timeout, a DNS
 * failure — is a real fault and is left to propagate.
 */
export const isWebhookRegistrationRefused = (cause: unknown): boolean =>
  cause instanceof SourceHttpError || cause instanceof SourceAuthError

/** The reverse of `LINEAR_PRIORITY_TOKENS`, for write-back. */
const LINEAR_PRIORITY_NUMBERS: Record<string, number> = {
  none: 0,
  urgent: 1,
  high: 2,
  medium: 3,
  low: 4,
}
