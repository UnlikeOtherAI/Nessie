import { z } from 'zod'
import { GitHubCiPullRequestSchema, GitHubCiRepositorySchema,
  type GitHubCiQuery, type GitHubCiReport } from '@nessie/schemas'
import type { McpToolResult } from '@nessie/mcp-client'

export type GitHubCiToolCall = (name: string, args: Record<string, unknown>) => Promise<McpToolResult>

/** GitHub's official MCP read contracts; no credentials leave their connector transport. */
const payload = (result: McpToolResult): unknown => {
  if (result.isError) throw new Error('GITHUB_CI_READ_FAILED')
  if (result.structuredContent) return result.structuredContent
  const text = z.array(z.object({ type: z.literal('text'), text: z.string() }))
    .parse(result.content).map(part => part.text).join('\n')
  return JSON.parse(text) as unknown
}
const searchResult = z.object({
  items: z.array(z.unknown()), total_count: z.number().int().nonnegative(),
  incomplete_results: z.boolean().optional(),
})
const repository = z.object({ full_name: GitHubCiRepositorySchema })
const pullRequest = z.object({
  number: z.number().int().positive(), title: z.string(), html_url: z.string(), updated_at: z.string(),
})

export const searchGitHubCiRepositories = async (call: GitHubCiToolCall, query: string) => {
  const result = searchResult.parse(payload(await call('search_repositories', { query, perPage: 50, page: 1 })))
  return { repositories: result.items.map(item => repository.parse(item).full_name),
    incomplete: Boolean(result.incomplete_results) || result.total_count > result.items.length }
}

export const readGitHubCi = async (call: GitHubCiToolCall, query: GitHubCiQuery): Promise<GitHubCiReport> => {
  const pullRequests = new Map<string, ReturnType<typeof GitHubCiPullRequestSchema.parse>>()
  let incomplete = false
  let succeeded = 0
  // Two calls at a time keep a long followed list from flooding the connector.
  for (let offset = 0; offset < query.repositories.length; offset += 2) {
    const names = query.repositories.slice(offset, offset + 2)
    const results = await Promise.allSettled(names.map(async name => {
      const order = query.sort === 'oldest' ? 'asc' : 'desc'
      const result = searchResult.parse(payload(await call('search_pull_requests', {
        query: 'repo:' + name + ' is:open status:failure sort:updated-' + order,
        perPage: query.perRepository, page: 1,
      })))
      return { result, pulls: result.items.slice(0, query.perRepository).map(item => {
        const pull = pullRequest.parse(item)
        const parsed = GitHubCiPullRequestSchema.parse({ repository: name, number: pull.number,
          title: pull.title, url: pull.html_url, updatedAt: pull.updated_at })
        const expected = '/' + name.toLowerCase() + '/pull/' + pull.number
        if (new URL(parsed.url).pathname.toLowerCase() !== expected) throw new Error('GITHUB_CI_INVALID_PULL')
        return parsed
      }) }
    }))
    for (const result of results) {
      if (result.status === 'rejected') { incomplete = true; continue }
      succeeded++
      incomplete ||= Boolean(result.value.result.incomplete_results)
      for (const pull of result.value.pulls) pullRequests.set(pull.url, pull)
    }
  }
  if (query.repositories.length && !succeeded) throw new Error('GITHUB_CI_READ_FAILED')
  return { pullRequests: [...pullRequests.values()], incomplete, checkedAt: new Date().toISOString() }
}
