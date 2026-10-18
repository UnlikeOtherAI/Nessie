import {
  type AssetStream,
  type BoardSourceAdapter,
  type ConnectResult,
  type ConnectionContext,
  type ContainerDescription,
  type ContainerDescriptor,
  type CredentialBundle,
  type NormalisedComment,
  type NormalisedItem,
  type OAuthExchangeInput,
  type OutboundChange,
  type RemoteItemQuery,
  SourceAuthError,
  SourceContainerGoneError,
  SourceHttpError,
  SourceRejectedError,
  type SyncCheckpoint,
  type SyncPage,
  type WebhookDelivery,
  type WebhookRegistration,
  type WebhookRequest,
  type WebhookSecrets,
  hmacHex,
  secureEquals,
} from '@nessie/board-sources'

import {
  createGitHubComment,
  deleteGitHubComment,
  describeRepositoryLabels,
  fetchGitHubAsset,
  labelNamesFor,
  updateGitHubComment,
} from './activity.js'
import {
  GITHUB_ALLOWED_HOSTS,
  GITHUB_API_HOST,
  GITHUB_WEB_HOST,
  type GitHubTransport,
  defaultGitHubTransport,
  graphql,
  isRepository,
  repoApi,
  restHeaders,
} from './http.js'
import { fetchCommentsLane, fetchIssueComments, fetchIssuesLane } from './lanes.js'
import {
  GITHUB_ASSET_HOSTS,
  GITHUB_ISSUE_STATES,
  isGitHubAssetUrl,
  type GitHubIssue,
  type ProjectV2Item,
  normaliseGitHubIssue,
  normaliseProjectItem,
} from './normalise.js'
import { gitHubSearchQuery } from './search.js'
import { PROJECT_ITEMS_QUERY, PROJECT_STATUS_QUERY, VIEWER_PROJECTS_QUERY } from './queries.js'
import { parseGitHubWebhook } from './webhook-parse.js'

export { GITHUB_ALLOWED_HOSTS, GITHUB_API_HOST, GITHUB_WEB_HOST } from './http.js'

export type GitHubAdapterConfig = {
  clientId: string
  clientSecret: string
  webhookSecret?: string
  /** Recorded answers in tests; production never sets it. */
  transport?: Partial<GitHubTransport>
}

/**
 * What a repository hook is asked for: `issues`, `issue_comment` and `label` —
 * the mirror holds issues, their comments and their labels, and every other
 * event would be a delivery the processor fetched an issue for and applied
 * nothing from. `issue_comment` is also the only way a deletion lands.
 */
export const buildRepositoryHookBody = (callback: {
  url: string
  secret: string
}): Record<string, unknown> => ({
  name: 'web',
  active: true,
  events: ['issues', 'issue_comment', 'label'],
  config: {
    url: callback.url,
    content_type: 'json',
    insecure_ssl: '0',
    secret: callback.secret,
  },
})

/**
 * GitHub as a board source, in two shapes.
 *
 * A **repository** contributes its issues, whose only states are open and
 * closed — there is no in-progress and no review, which is why an Issues board
 * maps to three states rather than four and why a person binds a label or a
 * Projects status if they want more.
 *
 * A **Projects v2 board** contributes its items, whose state is the `Status`
 * single-select and whose other fields map 1:1 onto custom fields. It is
 * GraphQL-only; there is no REST equivalent.
 */
export const createGitHubAdapter = (config: GitHubAdapterConfig): BoardSourceAdapter => {
  const http: GitHubTransport = { ...defaultGitHubTransport, ...config.transport }
  return {
    provider: 'github',
    incrementalPollingIntervalMs: 5 * 60 * 1000,
    allowedHosts: GITHUB_ALLOWED_HOSTS,

    // Only the host that serves nothing but uploads: the shared inline scanner
    // sees hosts, not paths, and `github.com` is mostly pages. Pasted
    // `github.com/user-attachments/…` files are found by this adapter's own
    // normaliser instead, and `fetchAsset` dials its own list.
    assetHosts: GITHUB_ASSET_HOSTS,
    isAssetUrl: isGitHubAssetUrl,

    auth: {
      oauth: {
        buildAuthorizeUrl: ({ state, redirectUri }) => {
          const url = new URL(`https://${GITHUB_WEB_HOST}/login/oauth/authorize`)
          url.searchParams.set('client_id', config.clientId)
          url.searchParams.set('redirect_uri', redirectUri)
          url.searchParams.set('state', state)
          url.searchParams.set('scope', 'repo read:project read:org')
          return url.toString()
        },

        exchange: async ({ code, redirectUri }: OAuthExchangeInput): Promise<ConnectResult> => {
          const token = await http.json<{
            access_token: string
            refresh_token?: string
            expires_in?: number
            scope?: string
          }>({
            url: `https://${GITHUB_WEB_HOST}/login/oauth/access_token`,
            method: 'POST',
            allowedHosts: GITHUB_ALLOWED_HOSTS,
            headers: { accept: 'application/json', 'content-type': 'application/json' },
            body: JSON.stringify({
              client_id: config.clientId,
              client_secret: config.clientSecret,
              code,
              redirect_uri: redirectUri,
            }),
          })
          const scopes = (token.scope ?? '').split(/[\s,]+/).filter(Boolean)
          const me = await http.json<{ id: number; login: string }>({
            url: `https://${GITHUB_API_HOST}/user`,
            allowedHosts: GITHUB_ALLOWED_HOSTS,
            headers: {
              authorization: `Bearer ${token.access_token}`,
              accept: 'application/vnd.github+json',
              'user-agent': 'nessie-board-source',
            },
          })
          return {
            externalAccountId: String(me.id),
            externalTenantId: '',
            credential: {
              accessToken: token.access_token,
              ...(token.refresh_token ? { refreshToken: token.refresh_token } : {}),
              ...(token.expires_in
                ? { expiresAt: new Date(Date.now() + token.expires_in * 1000).toISOString() }
                : {}),
              scopes,
            },
            grantedScopes: scopes,
          }
        },

        refresh: async (credential: CredentialBundle): Promise<CredentialBundle> => {
          // A classic OAuth token does not expire; only a GitHub App's
          // user-to-server token does, and only that one carries a refresh token.
          if (!credential.refreshToken) return credential
          const token = await http.json<{
            access_token: string
            refresh_token?: string
            expires_in?: number
          }>({
            url: `https://${GITHUB_WEB_HOST}/login/oauth/access_token`,
            method: 'POST',
            allowedHosts: GITHUB_ALLOWED_HOSTS,
            headers: { accept: 'application/json', 'content-type': 'application/json' },
            body: JSON.stringify({
              client_id: config.clientId,
              client_secret: config.clientSecret,
              grant_type: 'refresh_token',
              refresh_token: credential.refreshToken,
            }),
          })
          return {
            accessToken: token.access_token,
            refreshToken: token.refresh_token ?? credential.refreshToken,
            ...(token.expires_in
              ? { expiresAt: new Date(Date.now() + token.expires_in * 1000).toISOString() }
              : {}),
            scopes: credential.scopes,
          }
        },
      },
    },

    listContainers: async (ctx: ConnectionContext): Promise<ContainerDescriptor[]> => {
      const repositories = await http.json<
        { full_name: string; owner: { login: string }; name: string; has_issues: boolean }[]
      >({
        url: `https://${GITHUB_API_HOST}/user/repos?per_page=100&sort=updated`,
        allowedHosts: GITHUB_ALLOWED_HOSTS,
        assertCurrent: ctx.assertCurrent, signal: ctx.signal,
        headers: restHeaders(ctx),
      })

      const containers: ContainerDescriptor[] = repositories
        .filter((repository) => repository.has_issues)
        .map((repository) => ({
          key: `repo:${repository.full_name}`,
          container: {
            kind: 'repository',
            owner: repository.owner.login,
            repo: repository.name,
          },
          label: repository.full_name,
          hint: 'Issues',
        }))

      // Projects v2 has no REST listing at all.
      const projects = await graphql<{
        viewer: {
          projectsV2: { nodes: { id: string; number: number; title: string }[] }
        }
      }>(http, ctx, VIEWER_PROJECTS_QUERY).catch(() => null)
      for (const project of projects?.viewer.projectsV2.nodes ?? []) {
        containers.push({
          key: `project:${project.id}`,
          container: { kind: 'project', nodeId: project.id, number: project.number },
          label: project.title,
          hint: 'Projects board',
        })
      }
      return containers
    },

    describeContainer: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
    ): Promise<ContainerDescription> => {
      if (isRepository(container)) {
        const collaborators = await http.json<{ id: number; login: string }[]>({
          url: `${repoApi(container)}/collaborators?per_page=100`,
          allowedHosts: GITHUB_ALLOWED_HOSTS,
          assertCurrent: ctx.assertCurrent, signal: ctx.signal,
          headers: restHeaders(ctx),
        }).catch(() => [])
        return {
          states: GITHUB_ISSUE_STATES,
          // Labels are first-class (`labels` below), so they are no longer a
          // custom field the attach would create a *Labels* definition for.
          fields: [],
          labels: await describeRepositoryLabels(http, ctx, container),
          members: collaborators.map((person) => ({
            externalUserId: String(person.id),
            displayName: person.login,
          })),
        }
      }

      const data = await graphql<{
        node: {
          field?: {
            options?: { id: string; name: string }[]
          } | null
          fields?: { nodes: { name?: string; dataType?: string }[] }
        } | null
      }>(http, ctx, PROJECT_STATUS_QUERY, { projectId: String(container.nodeId ?? '') })
      if (!data.node) throw new SourceContainerGoneError('That project board is not reachable')

      const options = data.node.field?.options ?? []
      return {
        // Order is the board's own: the first column is where work starts and the
        // last is where it ends, which is the only signal a Projects board gives.
        states: options.map((option, index) => ({
          id: option.id,
          name: option.name,
          suggestedCategory:
            index === 0 ? 'todo' : index === options.length - 1 ? 'done' : 'in_progress',
        })),
        fields: (data.node.fields?.nodes ?? [])
          .filter((field) => field.name && field.name !== 'Status')
          .map((field) => ({
            key: field.name as string,
            label: field.name as string,
            type: field.dataType === 'NUMBER' ? 'number' : field.dataType === 'DATE' ? 'date' : 'text',
          })),
        members: [],
      }
    },

    fetchPage: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      checkpoint: SyncCheckpoint,
      options: { syncWindowDays: number },
    ): Promise<SyncPage> => {
      const since =
        checkpoint.since ??
        new Date(Date.now() - options.syncWindowDays * 24 * 60 * 60 * 1000).toISOString()

      if (isRepository(container)) {
        // Two lanes over one checkpoint, Linear's state machine: issues, then
        // the repository's comments flat on their own clock.
        return checkpoint.lane === 'comments'
          ? fetchCommentsLane(http, ctx, container, checkpoint)
          : fetchIssuesLane(http, ctx, container, checkpoint, options)
      }

      const data = await graphql<{
        node: {
          items: {
            nodes: ProjectV2Item[]
            pageInfo: { hasNextPage: boolean; endCursor: string | null }
          }
        } | null
      }>(http, ctx, PROJECT_ITEMS_QUERY, {
        projectId: String(container.nodeId ?? ''),
        ...(checkpoint.cursor ? { after: checkpoint.cursor } : {}),
      })
      if (!data.node) throw new SourceContainerGoneError('That project board is not reachable')

      const items = data.node.items.nodes
        .map(normaliseProjectItem)
        .filter((item): item is NormalisedItem => item !== null)
      const hasMore = data.node.items.pageInfo.hasNextPage
      return {
        items,
        hasMore,
        checkpoint: hasMore
          ? {
              phase: checkpoint.phase,
              since,
              cursor: data.node.items.pageInfo.endCursor as string,
            }
          : { phase: 'incremental', since: new Date().toISOString() },
      }
    },

    fetchItems: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      externalIds: string[],
    ): Promise<NormalisedItem[]> => {
      if (externalIds.length === 0 || !isRepository(container)) return []
      // The webhook path: each issue is re-read with its comments, so a comment
      // delivery lands in seconds rather than on the next lane pass.
      const issues = await Promise.all(
        externalIds.slice(0, 20).map(async (number) => {
          const issue = await http.json<GitHubIssue>({
            url: `${repoApi(container)}/issues/${number}`,
            allowedHosts: GITHUB_ALLOWED_HOSTS,
            assertCurrent: ctx.assertCurrent, signal: ctx.signal,
            headers: restHeaders(ctx),
          }).catch(() => null)
          if (!issue || issue.pull_request) return null
          const comments = await fetchIssueComments(http, ctx, container, issue.number)
          return normaliseGitHubIssue(issue, comments)
        }),
      )
      return issues.filter((item): item is NormalisedItem => item !== null)
    },

    searchItems: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      query: RemoteItemQuery,
    ): Promise<NormalisedItem[]> => {
      if (!isRepository(container)) return []
      const owner = String(container.owner ?? '')
      const repo = String(container.repo ?? '')
      const url = new URL(`https://${GITHUB_API_HOST}/search/issues`)
      url.searchParams.set('q', gitHubSearchQuery(owner, repo, query.text))
      url.searchParams.set('per_page', String(Math.min(query.limit, 100)))
      url.searchParams.set('sort', 'updated')
      const found = await http.json<{ items?: GitHubIssue[] }>({
        url: url.toString(),
        allowedHosts: GITHUB_ALLOWED_HOSTS,
        assertCurrent: ctx.assertCurrent, signal: ctx.signal,
        headers: restHeaders(ctx),
      })
      // The search index returns pull requests under the same shape; the board
      // mirrors issues only, so `fetchPage` filters them and so does this.
      return (found.items ?? [])
        .filter((issue) => !issue.pull_request)
        .map((issue) => normaliseGitHubIssue(issue))
    },

    /**
     * A repository hook, signed with a secret this deployment chooses.
     *
     * The App-level webhook is the other way in and stays supported through
     * `config.webhookSecret`, but it exists only where somebody configured one on
     * the App — so a source registers its own and the deployment needs nothing
     * set up to get pushed changes. A Projects v2 board has no per-source hook to
     * register (its events belong to the org, not to any repo), so it keeps its
     * declared poll.
     */
    ensureWebhook: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      callback: { url: string; secret: string },
    ): Promise<WebhookRegistration | null> => {
      if (!isRepository(container)) return null
      const owner = String(container.owner ?? '')
      const repo = String(container.repo ?? '')
      try {
        const created = await http.json<{ id?: number }>({
          url: `https://${GITHUB_API_HOST}/repos/${owner}/${repo}/hooks`,
          method: 'POST',
          allowedHosts: GITHUB_ALLOWED_HOSTS,
          assertCurrent: ctx.assertCurrent, signal: ctx.signal,
          headers: { ...restHeaders(ctx), 'content-type': 'application/json' },
          body: JSON.stringify(buildRepositoryHookBody(callback)),
        })
        if (!created.id) return null
        return {
          externalId: String(created.id),
          // A repository hook does not expire; GitHub disables one that keeps
          // failing, which the poll covers.
          expiresAt: null,
          signingSecret: callback.secret,
        }
      } catch (cause) {
        // Creating a hook needs admin on the repository, which a person who can
        // read its issues frequently does not have. That refusal is the ordinary
        // case, not a fault: the board keeps syncing on its poll rather than
        // going `misconfigured` and alerting about nothing.
        if (cause instanceof SourceHttpError || cause instanceof SourceAuthError) return null
        throw cause
      }
    },

    removeWebhook: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      externalId: string,
    ): Promise<void> => {
      if (!isRepository(container)) return
      await http.json({
        url: `https://${GITHUB_API_HOST}/repos/${String(container.owner ?? '')}/${String(
          container.repo ?? '',
        )}/hooks/${externalId}`,
        method: 'DELETE',
        allowedHosts: GITHUB_ALLOWED_HOSTS,
        assertCurrent: ctx.assertCurrent, signal: ctx.signal,
        headers: restHeaders(ctx),
      })
    },

    verifyWebhook: (request: WebhookRequest, secrets: WebhookSecrets): boolean => {
      const signature = request.headers['x-hub-signature-256']
      const secret = secrets.signingSecret ?? config.webhookSecret
      if (!signature || !secret) return false
      return secureEquals(signature, `sha256=${hmacHex('sha256', secret, request.rawBody)}`)
    },

    parseWebhook: (request: WebhookRequest): WebhookDelivery => parseGitHubWebhook(request),

    applyChange: async (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      item: { externalId: string; externalKey: string },
      change: OutboundChange,
    ): Promise<NormalisedItem> => {
      if (!isRepository(container)) {
        throw new SourceRejectedError(
          'GITHUB_PROJECT_READ_ONLY',
          'Writing back to a GitHub Projects board is not supported yet — change it in GitHub.',
        )
      }
      const number = item.externalKey.replace('#', '')

      const body: Record<string, unknown> = {}
      if (change.title !== undefined) body.title = change.title
      if (change.description !== undefined) body.body = change.description
      if (change.stateId !== undefined) {
        body.state = change.stateId === 'open' ? 'open' : 'closed'
        if (change.stateId === 'closed:not_planned') body.state_reason = 'not_planned'
        if (change.stateId === 'closed:completed') body.state_reason = 'completed'
      }
      if (change.assigneeExternalUserId !== undefined) {
        // GitHub assigns by login, and the id is what identity links store, so
        // the login is resolved rather than guessed from a display name.
        const login = change.assigneeExternalUserId
          ? (
              await http.json<{ login: string }>({
                url: `https://${GITHUB_API_HOST}/user/${change.assigneeExternalUserId}`,
                allowedHosts: GITHUB_ALLOWED_HOSTS,
                assertCurrent: ctx.assertCurrent, signal: ctx.signal,
                headers: restHeaders(ctx),
              })
            ).login
          : null
        body.assignees = login ? [login] : []
      }
      if (change.labelIds !== undefined) {
        body.labels = await labelNamesFor(http, ctx, container, change.labelIds)
      }

      const echo = await http.json<GitHubIssue>({
        url: `${repoApi(container)}/issues/${number}`,
        method: 'PATCH',
        allowedHosts: GITHUB_ALLOWED_HOSTS,
        assertCurrent: ctx.assertCurrent, signal: ctx.signal,
        headers: { ...restHeaders(ctx), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return normaliseGitHubIssue(echo)
    },

    fetchAsset: (ctx: ConnectionContext, asset: { url: string }): Promise<AssetStream | null> =>
      fetchGitHubAsset(http, ctx, asset),

    createComment: (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      item: { externalId: string; externalKey: string },
      body: string,
    ): Promise<NormalisedComment> => createGitHubComment(http, ctx, container, item, body),

    updateComment: (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      comment: { externalId: string },
      body: string,
    ): Promise<NormalisedComment> => updateGitHubComment(http, ctx, container, comment, body),

    deleteComment: (
      ctx: ConnectionContext,
      container: Record<string, unknown>,
      comment: { externalId: string },
    ): Promise<void> => deleteGitHubComment(http, ctx, container, comment),
  }
}
