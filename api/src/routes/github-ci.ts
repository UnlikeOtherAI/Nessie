import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { GitHubCiQuerySchema } from '@nessie/schemas'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { withGitHubCiConnection } from '../services/github-ci-connection.js'
import { readGitHubCi, searchGitHubCiRepositories } from '../services/github-ci-tools.js'
import type { RouteDeps } from './types.js'

export const registerGitHubCiRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const secretResolver = deps.secretResolver ?? createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
  for (const kind of ['connection', 'repositories', 'pull-requests'] as const) {
    app.route({ method: kind === 'connection' ? 'GET' : 'POST', url: '/api/dev/github-ci/' + kind,
      handler: async (request, reply) => {
        const actor = deps.requireActorContext(request, reply)
        if (!actor || !deps.requireUserActor(actor, reply)) return reply
        const query = kind === 'repositories'
          ? parseInput(z.object({ query: z.string().trim().min(2).max(200) }), request.body, reply)
          : kind === 'pull-requests' ? parseInput(GitHubCiQuerySchema, request.body, reply) : null
        if (kind !== 'connection' && !query) return reply
        try {
          const read = kind === 'repositories' && query && 'query' in query
            ? (call: Parameters<typeof readGitHubCi>[0]) => searchGitHubCiRepositories(call, query.query)
            : kind === 'pull-requests' && query && 'repositories' in query
              ? (call: Parameters<typeof readGitHubCi>[0]) => readGitHubCi(call, query) : undefined
          const result = await withGitHubCiConnection<unknown>({ prisma: deps.prisma, actor, secretResolver }, read)
          if (kind === 'connection') return createApiResponse(result.connection)
          if (result.result) return createApiResponse(result.result)
          sendApiError(reply, 409, 'GITHUB_CI_CONNECTION_REQUIRED', 'Connect GitHub before reading CI.')
        } catch {
          sendApiError(reply, 502, 'GITHUB_CI_UNAVAILABLE', 'GitHub checks could not be read. Try again.')
        }
        return reply
      } })
  }
}
