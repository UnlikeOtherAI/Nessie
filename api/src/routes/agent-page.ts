import { AgentStoreError, projectAgentPublishStanding } from '@nessie/team-admin'
import { AgentPublicationStandingSchema } from '@nessie/schemas'
import { createAgentStoreDeps } from './agent-store.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentPageSchema, AgentPageLiveSchema, AgentRecordSchema, agentPageOptionalMembers,
  agentPageMemberSchemas, type AgentPageMembers, type CompositeRefusal } from '@nessie/schemas'
import { createApiResponse, parseInput, parseOutput } from '../lib/api.js'
import { readCompositeMember, readCompositeOptionalMember, compositeFailureOf,
  reportCompositeMemberFailure, CompositeReadError } from '../lib/composite-read.js'
import { createAgentPageRead, AgentPageReadRefusal, agentNotFound,
  type AgentPageRead } from './agent-page-read.js'
import { readAgentDocuments } from './agent-documents.js'
import { readAgentAttention } from './agent-attention.js'
import { readAgentMailbox } from './agent-mailbox.js'
import { readAgentFunding } from './agent-model-funding.js'
import { readAgentRunningStatus, readAgentAvailability } from './agent-activity-routes.js'
import type { RouteDeps } from './types.js'
import { sendApiError } from '../lib/api.js'

export type AgentPageOperations = {
  record: (read: AgentPageRead) => Promise<z.infer<typeof AgentRecordSchema>>
} & { [Key in keyof AgentPageMembers]: (read: AgentPageRead) => Promise<AgentPageMembers[Key]> }

/** The header consumes the canonical standing, without loading a listing or origin. */
export const readAgentPublicationStanding = async (deps: RouteDeps, read: AgentPageRead) => {
  const agent = await read.agentFacts()
  if (!agent || read.actor.actor.actorType !== 'user') {
    throw new AgentStoreError('AGENT_NOT_FOUND', 'Agent not found')
  }
  const standing = await projectAgentPublishStanding(deps.prisma,
    createAgentStoreDeps(deps, read.knowledgeViewer, read), read.actor, agent,
    await read.live(), await read.editReadFacts())
  return { publishable: standing.manages, notPublishableReason: standing.reason }
}

export const createAgentPageOperations = (deps: RouteDeps): AgentPageOperations => ({
  record: read => read.record(),
  publicationStanding: read => readAgentPublicationStanding(deps, read),
  documents: read => readAgentDocuments(deps, read.actor, read.agentId, read),
  attention: read => readAgentAttention(deps, read.actor, read.agentId, read),
  mailbox: read => readAgentMailbox(deps, read.actor, read.agentId, read),
  funding: read => readAgentFunding(deps, read.actor, read.agentId, read),
  status: read => readAgentRunningStatus(deps, read.actor, read.agentId, read),
  availability: async read => await readAgentAvailability(deps, read.actor, read.agentId, await read.live(), read)
    ?? agentNotFound(),

})

const paths = { documents: 'docs', attention: 'attention', status: 'status', availability: 'availability',
  mailbox: 'mailbox', publicationStanding: 'publish-standing', funding: 'model-funding' } as const

/** Required record first; an unrelated member's refusal never blanks the page. */
export const readAgentPage = async (operations: AgentPageOperations, read: AgentPageRead,
  policy: { resolve: (error: CompositeReadError) => CompositeRefusal;
    report: (member: keyof AgentPageMembers, failure: CompositeRefusal) => void }, liveOnly = false) => {
  const record = liveOnly ? undefined : await readCompositeMember('record', async () =>
    parseOutput(AgentRecordSchema, await operations.record(read)))
  const members = liveOnly ? ['status', 'availability'] as const : agentPageOptionalMembers
  const outcomes = await Promise.all(members.map(async member => [member,
    await readCompositeOptionalMember(member, async () => {
      const schema: z.ZodType<unknown> = agentPageMemberSchemas[member]
      return parseOutput(schema, await operations[member](read))
    }, policy.resolve, policy.report),
  ] as const))
  const answer: Record<string, unknown> = record ? { record } : {}
  const refusals: Record<string, CompositeRefusal> = {}
  for (const [member, outcome] of outcomes) {
    if ('failure' in outcome) refusals[member] = outcome.failure
    else answer[member] = outcome.data
  }
  const response = { ...answer, ...(Object.keys(refusals).length ? { refusals } : {}) }
  return liveOnly ? parseOutput(AgentPageLiveSchema, response) : parseOutput(AgentPageSchema, response)
}

export const agentPageFailureOf = (error: CompositeReadError) => {
  if (error.cause instanceof AgentPageReadRefusal) return error.cause.failure
  if (error.member === 'publicationStanding' && error.cause instanceof AgentStoreError) {
    return { status: error.cause.statusCode, code: error.cause.code, message: error.cause.message,
      ...(error.cause.details === undefined ? {} : { details: error.cause.details }) }
  }
  return null
}

export const registerAgentPageRoutes = (app: FastifyInstance, deps: RouteDeps,
  operations = createAgentPageOperations(deps)) => {
  app.get('/api/agents/:agentId/publish-standing', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(z.object({ agentId: z.string().uuid() }), request.params, reply, 'params')
    if (!actor || !params) return reply
    try {
      return createApiResponse(parseOutput(AgentPublicationStandingSchema,
        await readAgentPublicationStanding(deps, createAgentPageRead(deps, actor, params.agentId))))
    } catch (error) {
      if (!(error instanceof AgentStoreError)) throw error
      return sendApiError(reply, error.statusCode, error.code, error.message, undefined, error.details)
    }
  })
  for (const liveOnly of [false, true]) {
    app.get(`/api/agents/:agentId/page${liveOnly ? '/live' : ''}`, async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      const params = parseInput(z.object({ agentId: z.string().uuid() }), request.params, reply, 'params')
      if (!actor || !params) return reply
      reply.header('Cache-Control', 'private, no-store')
      // A shared mailbox/viewer promise can fail two members with the same fault.
      // Keep the framework's fixed failure and global log once for that cause.
      const unknowns = new Map<unknown, CompositeRefusal>()
      const reported = new Set<CompositeRefusal>()
      try {
        return createApiResponse(await readAgentPage(operations, createAgentPageRead(deps, actor, params.agentId), {
          resolve: error => {
            const seen = unknowns.get(error.cause)
            if (seen) return seen
            const failure = compositeFailureOf(request, error, agentPageFailureOf)
            if (failure.status === 500 && failure.code === 'INTERNAL_ERROR'
              && error.cause !== null && typeof error.cause === 'object') unknowns.set(error.cause, failure)
            return failure
          },
          report: (member, failure) => {
            if (reported.has(failure)) return
            reported.add(failure)
            reportCompositeMemberFailure(request, `/api/agents/${params.agentId}/${paths[member]}`, failure)
          },
        }, liveOnly))
      } catch (error) {
        if (!(error instanceof CompositeReadError)) throw error
        const known = agentPageFailureOf(error)
        if (known) return sendApiError(reply, known.status, known.code, known.message, known.field, known.details)
        throw error.cause
      }
    })
  }
}
