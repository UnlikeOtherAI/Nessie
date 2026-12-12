import {
  allocateSmsNumber, configureSmsNumberRouting, ensureSmsInboxAccess, pauseSmsNumber,
  releaseSmsNumber, setSmsDestinationPermission, SmsDomainError,
  type CommsSmsRuntime, type SmsActor,
} from '@nessie/team-admin'
import { z } from 'zod'
import type { FileService } from '@nessie/runtime'
import { admitSmsAdministration } from '../../services/comms/sms-authority.js'
import {
  recoverSmsNumberOperation, SmsNumberDestinationInput, SmsNumberId, SmsNumberKeyInput,
  SmsNumberMessagingInput, SmsNumberPauseInput, SmsNumberSettingsInput,
} from '../../services/comms/sms-number-settings.js'
import { clientsCall, CLIENTS_UNAVAILABLE } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const withAdministration = async <T>(context: McpToolContext,
  work: (sms: CommsSmsRuntime, actor: SmsActor, teamId: string, files: FileService) => Promise<T>) => {
  requireScope(context.scopes, 'clients_write')
  const runtime = context.clients?.numberAdministration
  if (!runtime) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => {
    if (context.actorContext.actor.actorType !== 'user') throw new SmsDomainError('FORBIDDEN', 403)
    if (!runtime.sms) throw new SmsDomainError('SMS_NOT_CONFIGURED', 503)
    const admitted = await admitSmsAdministration(runtime.deps, runtime.sms, context.actorContext)
    const teamId = context.actorContext.tenant.teamId
    if (!teamId) throw new SmsDomainError('TEAM_REQUIRED')
    const scoped = { ...admitted, numberTeamId: teamId,
      authorizeTargetTeam: async (target: string) => target === teamId && admitted.authorizeTargetTeam(target) }
    return work(runtime.sms, scoped, teamId, runtime.deps.fileService)
  })
}

const numberId = SmsNumberId.describe('A number ID from the SMS directory.')
const settings = SmsNumberSettingsInput.omit({ teamId: true }).extend({
  numberId, unassign: z.boolean().optional(),
})
const pause = SmsNumberPauseInput.extend({ numberId })
const routing = SmsNumberKeyInput.extend({ numberId })
const messaging = SmsNumberMessagingInput.extend({ numberId })
const destination = SmsNumberDestinationInput.extend({ numberId })
const operation = z.object({ operationId: SmsNumberId, action: z.enum(['resume', 'reconcile']) }).strict()

const NumberUpdateActionSchema = z.enum(['settings', 'pause', 'routing', 'messaging', 'destination', 'inbox_access', 'release'])

export const smsNumberSettingsTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_sms_number_update', title: 'Configure, pause, route or release an SMS number', effect: 'write', openWorld: true,
    effectForInput: ({ action }) => action === 'release' ? 'delete' : 'write',
    description: 'Administer an SMS number in this team: `action` settings (name, description, optional unassign, revision), '
      + 'pause (paused, revision), routing (revision, idempotencyKey), messaging (revision, idempotencyKey, smartEncoding, validityPeriod), '
      + 'destination (revision, country, enabled), inbox_access (restore allocator Inbox grant), or release (delete runner; revision, idempotencyKey — returns number to carrier and ends billing).',
    inputSchema: {
      action: NumberUpdateActionSchema,
      numberId,
      revision: z.number().int().nonnegative().optional(),
      idempotencyKey: z.string().uuid().optional(),
      name: z.string().optional(),
      description: z.string().optional(),
      unassign: z.boolean().optional(),
      paused: z.boolean().optional(),
      smartEncoding: z.boolean().optional(),
      validityPeriod: z.number().int().min(1).max(36000).optional(),
      country: z.string().regex(/^[A-Z]{2}$/).optional(),
      enabled: z.boolean().optional(),
    },
    run: (context, input) => withAdministration(context, async (sms, actor, teamId) => {
      const action = NumberUpdateActionSchema.parse(input.action)
      if (action === 'settings') {
        const { unassign, ...body } = settings.parse({
          numberId: input.numberId, revision: input.revision, name: input.name,
          description: input.description, unassign: input.unassign,
        })
        return { id: (await allocateSmsNumber(sms, actor, { ...body, teamId: unassign ? null : teamId })).id }
      }
      if (action === 'pause') {
        return { id: (await pauseSmsNumber(sms, actor, pause.parse({
          numberId: input.numberId, revision: input.revision, paused: input.paused,
        }))).id }
      }
      if (action === 'release') {
        return releaseSmsNumber(sms, actor, routing.parse({
          numberId: input.numberId, revision: input.revision, idempotencyKey: input.idempotencyKey,
        }))
      }
      if (action === 'routing') {
        return configureSmsNumberRouting(sms, actor, routing.parse({
          numberId: input.numberId, revision: input.revision, idempotencyKey: input.idempotencyKey,
        }))
      }
      if (action === 'messaging') {
        const { smartEncoding, validityPeriod, ...key } = messaging.parse({
          numberId: input.numberId, revision: input.revision, idempotencyKey: input.idempotencyKey,
          smartEncoding: input.smartEncoding, validityPeriod: input.validityPeriod,
        })
        return configureSmsNumberRouting(sms, actor, { ...key, settings: { smartEncoding, validityPeriod } })
      }
      if (action === 'destination') {
        return setSmsDestinationPermission(sms, actor, destination.parse({
          numberId: input.numberId, revision: input.revision, country: input.country, enabled: input.enabled,
        }))
      }
      const allocation = await sms.prisma.smsAllocation.findFirst({ where: {
        numberId: numberId.parse(input.numberId), endedAt: null,
        endpoint: { organizationId: actor.organizationId, teamId, provider: 'sms' },
      }, select: { endpointId: true } })
      if (!allocation) throw new SmsDomainError('NOT_FOUND', 404)
      const result = await ensureSmsInboxAccess(sms, actor, { endpointId: allocation.endpointId, teamId })
      if (!result.granted) throw new SmsDomainError('INBOX_GRANT_UNAVAILABLE', 403)
      return { id: result.id }
    }),
  },
  {
    name: 'nessie_clients_sms_number_operation_recover', title: 'Recover an SMS operation', effect: 'write', openWorld: true,
    description: 'Reconcile an SMS application submission, number acquisition, legal address, routing or release. Use the existing operation ID and choose resume for a submission or routing operation that can continue.',
    inputSchema: operation.shape,
    run: (context, input) => withAdministration(context, (sms, actor, _teamId, files) =>
      recoverSmsNumberOperation(sms, actor, files, operation.parse(input), () => requireScope(context.scopes, 'clients_send'))),
  },
]
