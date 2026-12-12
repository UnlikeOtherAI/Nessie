import { createMcpClientsRuntime } from '../../mcp/clients-runtime.js'
import { resolveCommsMetaRuntime } from '../../routes/comms/meta-runtime.js'
import type { registerCommsOutboxRoutes } from '../../routes/comms/outbox.js'
import { commsLifecycleReaderFor, commsStagesReaderFor } from '../../routes/comms/overview.js'
import { type CommsSmsRuntime, resolveCommsSmsRuntime } from '../../routes/comms/sms-runtime.js'
import type { RouteDeps } from '../../routes/types.js'
import { createCommsTranslationActions } from '../../services/comms/translation-actions.js'
import { resolveWhatsAppTemplateRuntime } from '../../services/comms/whatsapp-templates/aws-client.js'
import { resolveTelephoneModel as resolveSavedTelephoneModel } from '../../services/voice/telephony/telephone-model-choice.js'
import type { TelephoneModel } from '../../services/voice/telephony/phone-paid-admission.js'
import { createUoaSmsRuntime } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'

export type ClientOptions = {
  smsRuntime?: CommsSmsRuntime | null
  outboxTransport?: Parameters<typeof registerCommsOutboxRoutes>[3]
  resolveTelephoneModel?: (agentId: string) => Promise<TelephoneModel | null>
}

/** HTTP and MCP must share provider clients, authorisation and delivery decisions. */
export function createClientsRuntime(app: FastifyInstance, deps: RouteDeps, overrides: ClientOptions) {
  const translation = createCommsTranslationActions(deps, app.log)
  const commsMeta = resolveCommsMetaRuntime(process.env, {
    warn: (message) => app.log.warn(message),
  })
  const smsBillingRecovery = createUoaSmsRuntime()
  const commsSms = overrides.smsRuntime !== undefined ? overrides.smsRuntime : resolveCommsSmsRuntime({
    prisma: deps.prisma, env: process.env,
    attachNumberBilling: smsBillingRecovery?.attachNumber,
    endNumberBilling: smsBillingRecovery?.endNumber,
    cancelNumberPayment: smsBillingRecovery
      ? (resourceId) => smsBillingRecovery.cancelNumber(resourceId, 'acquisition_unavailable')
      : undefined,
    warn: (message) => app.log.warn(message) })
  const resolveTelephoneModel = overrides.resolveTelephoneModel
    ?? ((agentId: string) => resolveSavedTelephoneModel(deps.prisma, agentId))
  const commsLifecycle = commsLifecycleReaderFor(deps)
  const commsStages = commsStagesReaderFor(deps)
  const whatsappTemplates = resolveWhatsAppTemplateRuntime(process.env,
    { warn: (message) => app.log.warn(message) })
  const mcpClients = createMcpClientsRuntime(deps, { meta: commsMeta, sms: commsSms, stages: commsStages,
    lifecycle: commsLifecycle, logger: app.log, translation, whatsapp: whatsappTemplates,
    outboxTransport: overrides.outboxTransport, resolveTelephoneModel })
  return { translation, commsMeta, commsSms, resolveTelephoneModel, commsLifecycle, commsStages,
    whatsappTemplates, mcpClients, outboxTransport: overrides.outboxTransport }
}
