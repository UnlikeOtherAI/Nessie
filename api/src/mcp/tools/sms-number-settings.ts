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

export const smsNumberSettingsTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_sms_number_settings_set', title: 'Edit SMS number settings', effect: 'write',
    description: 'Save the name and description of a number in this team, assign it here or unassign it. Get its current revision from nessie_clients_sms_team_numbers or find an unallocated number with nessie_clients_sms_directory.',
    inputSchema: settings.shape,
    run: (context, input) => withAdministration(context, async (sms, actor, teamId) => {
      const { unassign, ...body } = settings.parse(input)
      return { id: (await allocateSmsNumber(sms, actor, { ...body, teamId: unassign ? null : teamId })).id }
    }),
  },
  {
    name: 'nessie_clients_sms_number_pause', title: 'Pause or resume an SMS number', effect: 'write', openWorld: true,
    description: 'Pause a number or resume it after checking its carrier routing and sender readiness. Use the current revision from the SMS directory.',
    inputSchema: pause.shape,
    run: (context, input) => withAdministration(context, async (sms, actor) => ({
      id: (await pauseSmsNumber(sms, actor, pause.parse(input))).id,
    })),
  },
  {
    name: 'nessie_clients_sms_number_release', title: 'Release an SMS number', effect: 'delete', openWorld: true,
    description: 'Return a number to the carrier and end its monthly billing. Use its current revision from the SMS directory and keep the same key when retrying.',
    inputSchema: routing.shape,
    run: (context, input) => withAdministration(context, (sms, actor) =>
      releaseSmsNumber(sms, actor, routing.parse(input))),
  },
  {
    name: 'nessie_clients_sms_number_routing_set', title: 'Configure SMS routing', effect: 'write', openWorld: true,
    description: 'Configure the carrier routing for a number in this team. Use the current revision from the SMS directory and keep the same key when retrying.',
    inputSchema: routing.shape,
    run: (context, input) => withAdministration(context, (sms, actor) =>
      configureSmsNumberRouting(sms, actor, routing.parse(input))),
  },
  {
    name: 'nessie_clients_sms_number_messaging_set', title: 'Edit SMS encoding and validity', effect: 'write', openWorld: true,
    description: 'Set smart encoding and the validity period in seconds on the number’s carrier messaging service. Use the current number revision and keep the same key when retrying.',
    inputSchema: messaging.shape,
    run: (context, input) => withAdministration(context, (sms, actor) => {
      const { smartEncoding, validityPeriod, ...key } = messaging.parse(input)
      return configureSmsNumberRouting(sms, actor, { ...key, settings: { smartEncoding, validityPeriod } })
    }),
  },
  {
    name: 'nessie_clients_sms_number_destination_set', title: 'Set an SMS destination country', effect: 'write', openWorld: true,
    description: 'Allow or block an SMS destination country on the number. Allowing a country requires verified carrier permission. Use the current number revision.',
    inputSchema: destination.shape,
    run: (context, input) => withAdministration(context, (sms, actor) =>
      setSmsDestinationPermission(sms, actor, destination.parse(input))),
  },
  {
    name: 'nessie_clients_sms_number_operation_recover', title: 'Recover an SMS operation', effect: 'write', openWorld: true,
    description: 'Reconcile an SMS application submission, number acquisition, legal address, routing or release. Use the existing operation ID and choose resume for a submission or routing operation that can continue.',
    inputSchema: operation.shape,
    run: (context, input) => withAdministration(context, (sms, actor, _teamId, files) =>
      recoverSmsNumberOperation(sms, actor, files, operation.parse(input), () => requireScope(context.scopes, 'clients_send'))),
  },
  {
    name: 'nessie_clients_sms_inbox_access', title: 'Restore initial SMS Inbox access', effect: 'write',
    description: 'Restore the original allocator’s missing Inbox grant for a number in this team. An explicit access change takes precedence.',
    inputSchema: { numberId },
    run: (context, input) => withAdministration(context, async (sms, actor, teamId) => {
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
]
