import type { Prisma } from '@prisma/client'
import { sourceFetchJson, type ConnectionContext } from '@nessie/board-sources'
import { z } from 'zod'
import { sha } from './ticket-work-delivery.js'
import { readDeliveryChecks } from './ticket-work-github-checks.js'

export const PR_URL = /^https:\/\/github\.com\/([a-z\d-]+\/[a-z\d_.-]+)\/pull\/([1-9]\d*)$/i
export const repository = z.object({ kind: z.literal('repository'), owner: z.string(), repo: z.string() })
const pullRequest = z.object({
  html_url: z.string(), number: z.number().int().positive(), created_at: z.string().datetime(), body: z.string(),
  base: z.object({ ref: z.literal('main'), repo: z.object({ id: z.number().int().positive(), full_name: z.string() }) }),
  head: z.object({ sha }), merged: z.boolean(), state: z.enum(['open', 'closed']),
  merged_at: z.string().datetime().nullable(), merge_commit_sha: sha.nullable(),
  merged_by: z.object({ id: z.number().int().positive() }).nullable(),
})

const linksTicket = (body: string, taskId: string, projectId: string, publicUrl?: string): boolean => {
  // Match an actual URL to this ticket, including the API link used by existing sessions.
  const configuredOrigin = publicUrl ? URL.parse(publicUrl)?.origin : undefined
  return [...body.matchAll(/https:\/\/[^\s<>()"'\x60]+/g)].some(([link]) => {
    const url = URL.parse(link)
    if (!url || url.username || url.password || !(url.origin === configuredOrigin
      || url.hostname === 'nessie.works' || url.hostname.endsWith('.nessie.works'))) return false
    // Existing pull request bodies may still cite the previous ticket URL.
    return url.pathname === `/api/v1/tasks/${taskId}` || url.pathname === `/api/tasks/${taskId}`
      || (url.pathname.endsWith(`/projects/${projectId}/board`) && url.searchParams.get('task') === taskId)
  })
}

export const readTicketPullRequest = async (
  connection: ConnectionContext, source: { id: string; connectionId: string },
  work: { pullRequestUrl: string; taskId: string; projectId: string; startedAt: Date },
  publicUrl?: string, readGitHub = sourceFetchJson,
) => {
  const url = PR_URL.exec(work.pullRequestUrl)
  if (!url?.[1] || !url[2] || !connection.authorityEpochId) return
  const [, name, number] = url
  const get = (url: string, body?: string) => readGitHub<unknown>({
    url, allowedHosts: ['api.github.com'],
    ...(body ? { method: 'POST', body } : {}),
    ...(connection.assertCurrent ? { assertCurrent: connection.assertCurrent } : {}),
    ...(connection.signal ? { signal: connection.signal } : {}),
    headers: { authorization: `Bearer ${connection.credential.accessToken}`, accept: 'application/vnd.github+json',
      ...(body ? { 'content-type': 'application/json' } : {}),
      'x-github-api-version': '2022-11-28', 'user-agent': 'nessie-board-source' },
  })
  const repoUrl = `https://api.github.com/repos/${name}`
  const repo = z.object({ id: z.number().int().positive(), full_name: z.string() }).safeParse(await get(repoUrl))
  if (!repo.success || repo.data.full_name.toLowerCase() !== name.toLowerCase()) return
  const result = pullRequest.safeParse(await get(`${repoUrl}/pulls/${number}`))
  if (!result.success) return
  const pr = result.data
  const openedAt = Date.parse(pr.created_at)
  if (pr.html_url.toLowerCase() !== work.pullRequestUrl.toLowerCase() || String(pr.number) !== number
    || pr.base.repo.full_name.toLowerCase() !== name.toLowerCase()
    || repo.data.id !== pr.base.repo.id || openedAt < Math.floor(work.startedAt.getTime() / 1000) * 1000
    || (pr.merged_at && Date.parse(pr.merged_at) < openedAt)
    || !linksTicket(pr.body, work.taskId, work.projectId, publicUrl)) return

  const target = { sourceId: source.id, connectionId: source.connectionId, repositoryId: repo.data.id,
    epochId: connection.authorityEpochId,
    pullNumber: pr.number, target: pr.base.ref, head: pr.head.sha }
  const merge = pr.merged && pr.state === 'closed' && pr.merge_commit_sha && pr.merged_at && pr.merged_by
    ? { ...target, mergeCommit: pr.merge_commit_sha, mergedAt: pr.merged_at, mergedByGitHubId: pr.merged_by.id } : null
  if (!merge && (pr.merged || pr.state !== 'open')) return
  const checks = await readDeliveryChecks(get, name, pr.number, target.head, repo.data.id, Boolean(merge))
    .catch(() => null)
  return { pr, target, merge, checks }
}

export const repositorySource = async (db: Prisma.TransactionClient, work: { projectId: string },
  organizationId: string, name: string) => {
  const sources = await db.boardSource.findMany({
    where: { projectId: work.projectId, organizationId, provider: 'github', healthState: 'active',
      containerKey: { equals: `repo:${name}`, mode: 'insensitive' },
      OR: [{ boardId: null }, { board: { archivedAt: null } }] },
    select: { id: true, connectionId: true, container: true },
    take: 2,
  })
  if (sources.length !== 1) return null
  const source = sources[0]!
  const parsed = repository.safeParse(source.container)
  return parsed.success && `${parsed.data.owner}/${parsed.data.repo}`.toLowerCase() === name.toLowerCase()
    ? source : null
}

/** The forge verifies ancestry in the same repository and authorization epoch as the merge. */
export async function githubDeploymentContainsMerge(
  connection: ConnectionContext, name: string, mergedSha: string, deployedSha: string,
  readGitHub = sourceFetchJson,
) {
  if (connection.provider !== 'github' || !connection.authorityEpochId) return false
  const result = await readGitHub<unknown>({
    url: `https://api.github.com/repos/${name}/compare/${mergedSha}...${deployedSha}`,
    allowedHosts: ['api.github.com'],
    ...(connection.assertCurrent ? { assertCurrent: connection.assertCurrent } : {}),
    ...(connection.signal ? { signal: connection.signal } : {}),
    headers: { authorization: `Bearer ${connection.credential.accessToken}`,
      accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  })
  const comparison = z.object({
    status: z.enum(['ahead', 'identical']),
    merge_base_commit: z.object({ sha }),
    base_commit: z.object({ sha }),
  }).safeParse(result)
  return comparison.success && comparison.data.merge_base_commit.sha === mergedSha
    && comparison.data.base_commit.sha === mergedSha
}
