import type { FastifyRequest } from 'fastify'
import { verifyVoiceDeviceCredential } from '../services/voice/voice-device-credential.js'
import type { RouteDeps } from './types.js'

/** A WebSocket outlives the HTTP upgrade. Admit each action with its original credential. */
export const readVoiceStreamActor = async (deps: RouteDeps, request: FastifyRequest) => {
  if (request.voiceCredential) {
    const token = deps.getAuthorizationToken(request)
    if (!token) return null
    const checked = await verifyVoiceDeviceCredential(deps.prisma, token, deps.authorizeUoa)
    return checked.ok ? checked.actorContext : null
  }
  return (await deps.authenticateRequest(request, null))?.actorContext ?? null
}
