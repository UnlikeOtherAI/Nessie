import type { ConnectionContext, NormalisedItem, OutboundChange } from '@nessie/board-sources'
import { SourceHttpError, SourceRejectedError } from '@nessie/board-sources'
import { GITHUB_ALLOWED_HOSTS, GITHUB_API_HOST, type GitHubTransport, isRepository, repoApi, restHeaders } from './http.js'
import { type GitHubIssue, normaliseGitHubIssue } from './normalise.js'
import { labelNamesFor } from './activity.js'
import { GITHUB_PROGRESS_LABEL, GITHUB_PROGRESS_STATE, hasProgressLabel } from './issue-workflow.js'

/** Create only when missing; another writer creating it first is an ordinary success. */
const ensureProgressLabel = async (
  http: GitHubTransport, ctx: ConnectionContext, container: Record<string, unknown>,
): Promise<void> => {
  const read = () => http.json({ url: `${repoApi(container)}/labels/${GITHUB_PROGRESS_LABEL}`,
    allowedHosts: GITHUB_ALLOWED_HOSTS, assertCurrent: ctx.assertCurrent, signal: ctx.signal,
    headers: restHeaders(ctx) })
  try { await read(); return } catch (error) {
    if (!(error instanceof SourceHttpError && error.status === 404)) throw error
  }
  try {
    await http.json({ url: `${repoApi(container)}/labels`, method: 'POST',
      allowedHosts: GITHUB_ALLOWED_HOSTS, assertCurrent: ctx.assertCurrent, signal: ctx.signal,
      headers: { ...restHeaders(ctx), 'content-type': 'application/json' },
      body: JSON.stringify({ name: GITHUB_PROGRESS_LABEL, color: '1d76db',
        description: 'Work has started on this issue.' }) })
  } catch (error) {
    if (!(error instanceof SourceHttpError && error.status === 422)) throw error
    await read()
  }
}

export const applyRepositoryIssueChange = async (
  http: GitHubTransport, ctx: ConnectionContext, container: Record<string, unknown>,
  item: { externalId: string; externalKey: string }, change: OutboundChange,
): Promise<NormalisedItem> => {
  if (!isRepository(container)) {
    throw new SourceRejectedError(
      'GITHUB_PROJECT_READ_ONLY',
      'Writing back to a GitHub Projects board is not supported yet — change it in GitHub.',
    )
  }
  if (change.stateId !== undefined && !['open', GITHUB_PROGRESS_STATE, 'closed:completed',
    'closed:not_planned'].includes(change.stateId)) {
    throw new SourceRejectedError('GITHUB_STATE_UNSUPPORTED', 'Choose Open, In Progress or Closed for this GitHub issue.')
  }
  const number = item.externalKey.replace('#', '')

  const body: Record<string, unknown> = {}
  if (change.title !== undefined) body.title = change.title
  if (change.description !== undefined) body.body = change.description
  if (change.stateId !== undefined) {
    body.state = change.stateId === 'open' || change.stateId === GITHUB_PROGRESS_STATE ? 'open' : 'closed'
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
  if (change.stateId !== undefined) {
    const active = change.stateId === GITHUB_PROGRESS_STATE
    if (active && !hasProgressLabel(echo)) {
      await ensureProgressLabel(http, ctx, container)
      await http.json({ url: `${repoApi(container)}/issues/${number}/labels`, method: 'POST',
        allowedHosts: GITHUB_ALLOWED_HOSTS, assertCurrent: ctx.assertCurrent, signal: ctx.signal,
        headers: { ...restHeaders(ctx), 'content-type': 'application/json' },
        body: JSON.stringify({ labels: [GITHUB_PROGRESS_LABEL] }) })
    } else if (!active && hasProgressLabel(echo)) {
      try {
        await http.json({ url: `${repoApi(container)}/issues/${number}/labels/${GITHUB_PROGRESS_LABEL}`,
          method: 'DELETE', allowedHosts: GITHUB_ALLOWED_HOSTS,
          assertCurrent: ctx.assertCurrent, signal: ctx.signal, headers: restHeaders(ctx) })
      } catch (error) {
        if (!(error instanceof SourceHttpError && error.status === 404)) throw error
      }
    } else return normaliseGitHubIssue(echo)
    return normaliseGitHubIssue(await http.json<GitHubIssue>({
      url: `${repoApi(container)}/issues/${number}`, allowedHosts: GITHUB_ALLOWED_HOSTS,
      assertCurrent: ctx.assertCurrent, signal: ctx.signal, headers: restHeaders(ctx) }))
  }
  return normaliseGitHubIssue(echo)
}
