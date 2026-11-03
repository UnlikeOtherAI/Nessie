import type { FastifyInstance } from 'fastify'
import { createRequestTiming, formatServerTiming, runWithRequestTiming } from '@nessie/runtime'

/**
 * Every API response names where its request waited: `admission` (token,
 * revocation and the UOA verdict) and `uoa` (the UOA calls this request made,
 * with their count as the description). Hijacked streams set their own headers
 * and carry none.
 */
export const registerServerTiming = (app: FastifyInstance): void => {
  app.decorateRequest('serverTiming', null)
  // A callback hook roots the rest of the request's lifecycle in its own timing context.
  app.addHook('onRequest', (request, _reply, done) => {
    const timing = createRequestTiming()
    request.serverTiming = timing
    runWithRequestTiming(timing, done)
  })
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.serverTiming) reply.header('Server-Timing', formatServerTiming(request.serverTiming))
    return payload
  })
}
