import type { GitHubCiConnection, GitHubCiQuery, GitHubCiReport } from '@nessie/schemas'

const repositories = ['UnlikeOtherAI/Nessie', 'UnlikeOtherAI/nessie-computer', 'UnlikeOtherAI/nessie-skills']
export const createCiFixture = (params: URLSearchParams) => ({
  params, reads: [] as { path: string; body: unknown }[], error: 0, disconnected: false, attempts: 0,
})
const error = (status: number) => new Response(JSON.stringify({ error: {
  code: 'GITHUB_CI_UNAVAILABLE', message: 'GitHub checks are unavailable',
} }), { status, headers: { 'content-type': 'application/json' } })

export const answerGithubCi = (githubCiFixture: ReturnType<typeof createCiFixture>, url: string, init?: RequestInit) => {
  if (!url.startsWith('/api/v1/executors/dev/github-ci/')) return undefined
  const { params } = githubCiFixture
  const body: unknown = init?.body ? JSON.parse(String(init.body)) : null
  githubCiFixture.reads.push({ path: url, body })
  if (githubCiFixture.error) return error(githubCiFixture.error)
  const state = githubCiFixture.disconnected ? 'disconnected' : params.get('ci') ?? 'ready'
  if (state === 'error') return error(503)
  if (url.endsWith('/connection')) {
    const connection: GitHubCiConnection = {
      preferenceScope: 'fixture-org:' + (params.get('ciTeam') ?? 'team-a') + ':fixture-person',
      appPath: '/admin/apps/github?connect=true',
      status: state === 'disconnected' || state === 'reconnect' || state === 'unsupported' ? state : 'ready',
      incomplete: false,
    }
    return { data: connection }
  }
  if (url.endsWith('/repositories')) {
    if (params.get('ciSearch') === 'recovery') {
      if ((body as { query: string }).query !== 'UnlikeOtherAI') {
        return { data: { repositories: [], incomplete: false } }
      }
      const attempt = ++githubCiFixture.attempts
      if (attempt === 1) return { data: { repositories: [], incomplete: true } }
      if (attempt === 2) return error(503)
      if (attempt === 3) return { data: { repositories: repositories.slice(0, 1), incomplete: true } }
    }
    return { data: { repositories, incomplete: false } }
  }
  const query = body as GitHubCiQuery
  const report: GitHubCiReport = { checkedAt: new Date().toISOString(), incomplete: state === 'partial',
    pullRequests: state === 'clear' ? [] : query.repositories.flatMap((repository, index) =>
      Array.from({ length: 5 }, (_, number) => ({ repository, number: number + 100,
        title: ['Restore saved repository choices', 'Retry interrupted uploads', 'Keep team navigation independent',
          'Fix check reporting', 'Handle expired sign-in'][number]!,
        url: 'https://github.com/' + repository + '/pull/' + (number + 100),
        updatedAt: new Date(Date.now() - ((5 - number) * 60 + index) * 60_000).toISOString(),
      })).sort((a, b) => (query.sort === 'oldest' ? 1 : -1) * (Date.parse(a.updatedAt) - Date.parse(b.updatedAt)))
        .slice(0, query.perRepository)) }
  return { data: report }
}
