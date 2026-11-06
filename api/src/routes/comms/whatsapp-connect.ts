import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { WhatsAppConnectInputSchema, WhatsAppConnectViewSchema, WhatsAppConnectStartSchema,
  WhatsAppConnectListSchema, WhatsAppConnectStatusSchema } from '@nessie/schemas'
import { beginWhatsAppConnect, cancelWhatsAppConnect, confirmWhatsAppConnect, listWhatsAppConnect,
  readWhatsAppConnect, relaunchWhatsAppConnect, recoverWhatsAppConnect,
  resolveSelectedTeamManagement, SelectedTeamManagementError,
  sweepWhatsAppRegistrations, sweepWhatsAppReceipts, WhatsAppConnectError, type WhatsAppRuntime } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import type { RouteDeps } from '../types.js'
import { createMaintenanceTimers } from '../../services/maintenance-timers.js'
import { registerWhatsAppSignupRoutes } from './whatsapp-signup.js'
import { registerWhatsAppWebhookRoutes } from './whatsapp-webhooks.js'

const Params = z.object({ id: z.string().uuid() }).strict()
const Query = z.object({ cursor: z.string().uuid().optional() }).strict()
const Empty = z.object({}).strict()
export const registerWhatsAppConnectRoutes = (app: FastifyInstance, deps: RouteDeps,
  runtime: WhatsAppRuntime | null, options: { recovery?: boolean } = {}) => {
  registerWhatsAppSignupRoutes(app, runtime)
  registerWhatsAppWebhookRoutes(app, runtime)
  const person = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const fail = (reply: FastifyReply, error: unknown) => {
    if (error instanceof WhatsAppConnectError) return sendApiError(reply, error.status, error.code, error.message)
    throw error
  }
  const noStore = (reply: FastifyReply) => { reply.header('Cache-Control', 'private, no-store') }
  app.get('/api/comms/whatsapp/status', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor) return reply
    noStore(reply)
    let canManage = false
    try { canManage = (await resolveSelectedTeamManagement(deps.prisma, actor)).canManageTeam } catch (error) {
      if (!(error instanceof SelectedTeamManagementError)) throw error
    }
    return createApiResponse(WhatsAppConnectStatusSchema.parse({ configured: runtime?.admitNew ?? false, canManage }))
  })
  app.get('/api/comms/whatsapp/connect', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor) return reply
    const query = parseInput(Query, request.query, reply, 'query')
    if (!query) return reply
    noStore(reply)
    try {
      const result = await listWhatsAppConnect(deps.prisma, actor, query.cursor)
      return createApiResponse(WhatsAppConnectListSchema.parse(result))
    }
    catch (error) { return fail(reply, error) }
  })
  app.post('/api/comms/whatsapp/connect', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const body = parseInput(WhatsAppConnectInputSchema, request.body, reply)
    if (!body) return reply
    if (!runtime?.admitNew) return sendApiError(reply, 503, 'WHATSAPP_NOT_CONFIGURED', 'WhatsApp is not set up on this server')
    noStore(reply)
    try {
      return createApiResponse(WhatsAppConnectStartSchema.parse(await beginWhatsAppConnect(deps.prisma, actor,
        body, runtime.publicOrigin)))
    } catch (error) { return fail(reply, error) }
  })
  app.get('/api/comms/whatsapp/connect/:id', async (request, reply) => {
    const actor = person(request, reply)
    const params = actor && parseInput(Params, request.params, reply, 'params')
    if (!actor || !params) return reply
    noStore(reply)
    try {
      const result = await readWhatsAppConnect(deps.prisma, actor, params.id)
      return createApiResponse(WhatsAppConnectViewSchema.parse(result))
    }
    catch (error) { return fail(reply, error) }
  })
  for (const action of ['complete', 'cancel', 'relaunch', 'resume', 'retry'] as const) {
    app.post(`/api/comms/whatsapp/connect/:id/${action}`, async (request, reply) => {
      const actor = person(request, reply)
      if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
      const params = parseInput(Params, request.params, reply, 'params')
      if (!params || !parseInput(Empty, request.body ?? {}, reply)) return reply
      noStore(reply)
      if (action !== 'cancel' && !runtime?.admitNew) {
        return sendApiError(reply, 503, 'WHATSAPP_NOT_CONFIGURED', 'WhatsApp is not set up on this server')
      }
      try {
        if (action === 'relaunch') return createApiResponse(WhatsAppConnectStartSchema.parse(
          await relaunchWhatsAppConnect(deps.prisma, actor, params.id, runtime!.publicOrigin)))
        if (action === 'resume' || action === 'retry') return createApiResponse(WhatsAppConnectViewSchema.parse(
          await recoverWhatsAppConnect(deps.prisma, actor, params.id, action === 'retry')))
        const result = action === 'cancel' ? await cancelWhatsAppConnect(deps.prisma, actor, params.id)
          : await confirmWhatsAppConnect(deps.prisma, actor, params.id, runtime!.provider.parentAccountSid)
        return createApiResponse(WhatsAppConnectViewSchema.parse(result))
      } catch (error) { return fail(reply, error) }
    })
  }
  if (runtime && options.recovery !== false) {
    const timers = createMaintenanceTimers()
    const sweep = async () => {
      try { await sweepWhatsAppRegistrations(runtime) } catch {
        app.log.warn('WhatsApp registration reconciliation will retry')
      }
      try { await sweepWhatsAppReceipts(runtime.prisma) } catch {
        app.log.warn('WhatsApp receipt recovery will retry')
      }
    }
    app.addHook('onReady', async () => { timers.every(15_000, sweep) })
    app.addHook('onClose', async () => { runtime.provider.close(); await timers.stop() })
  }
}
