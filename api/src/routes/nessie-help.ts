import { nessieHelp, type NessieHelp } from '@nessie/runtime'
import { NessieHelpInputSchema, NessieHelpResultSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput } from '../lib/api.js'
import type { RouteDeps } from './types.js'

/**
 * Help with Nessie itself for a program on the page: the same answer an agent
 * gets from `nessie_help` (docs/standards/help-and-navigation.md). It reads the
 * published guide and the page map only, so any signed-in caller may ask.
 */
export const registerNessieHelpRoute = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'requireActorContext'>,
  help: NessieHelp = nessieHelp,
): void => {
  app.get('/api/v1/identity/nessie-help', async (request, reply) => {
    if (!deps.requireActorContext(request, reply)) return reply
    const query = parseInput(NessieHelpInputSchema, request.query, reply, 'query')
    if (!query) return reply
    return createApiResponse(NessieHelpResultSchema.parse(await help(query)))
  })
}
