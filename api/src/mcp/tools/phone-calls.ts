import { SmsDomainError } from '@nessie/team-admin'
import { z } from 'zod'
import { UoaBillingError } from '../../services/uoa-billing-client.js'
import {
  endPhoneCall, PhoneCallId, PhoneCallPlaceInput, PhoneCallTransferInput, placePhoneCall, transferPhoneCall,
} from '../../services/voice/telephony/phone-call-actions.js'
import {
  listPhoneCalls, PhoneCallListInput, PhoneCallUsageInput, readPhoneHistory, readTeamPhoneUsage,
  resolvePhoneActorAccess,
} from '../../services/voice/telephony/phone-call-reads.js'
import { clientsCall, CLIENTS_UNAVAILABLE } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpClientsRuntime } from '../clients-runtime.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

type Runtime = NonNullable<McpClientsRuntime['numberAdministration']>
type CallAccess = NonNullable<Awaited<ReturnType<typeof resolvePhoneActorAccess>>>

const withCalls = async <T>(context: McpToolContext, scope: 'clients_read' | 'clients_write' | 'clients_send',
  manage: boolean, work: (runtime: Runtime, access: CallAccess) => Promise<T>) => {
  requireScope(context.scopes, scope)
  const runtime = context.clients?.numberAdministration
  if (!runtime) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => {
    const access = await resolvePhoneActorAccess(runtime.deps, context.actorContext, manage)
    if (!access) throw new SmsDomainError('FORBIDDEN', 403)
    return work(runtime, access)
  })
}

const call = z.object({ callId: PhoneCallId.describe('A call ID from nessie_clients_phone_call_list or nessie_clients_phone_call_place.') })
const transfer = PhoneCallTransferInput.extend(call.shape)
const CallControlActionSchema = z.enum(['end', 'transfer'])

const dispatchCall = async <T>(work: () => Promise<T>, unavailable: string) => {
  try {
    return await work()
  } catch (error) {
    if (error instanceof SmsDomainError || error instanceof UoaBillingError) throw error
    throw new SmsDomainError(unavailable, 503)
  }
}

export const phoneCallTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_phone_call_list', title: 'List phone calls', effect: 'read',
    description: 'List the recent calls you can see in this team, with their statuses, durations, whether you can read their history and endedFor: credits_exhausted when Nessie ended a call because the organisation ran out of credits, time_limit at the longest a call can last, otherwise null. Give numberId for one number’s recent calls.',
    inputSchema: PhoneCallListInput.shape,
    run: (context, input) => withCalls(context, 'clients_read', false, ({ deps }, access) =>
      listPhoneCalls(deps.prisma, access.actor, access.canManageTeam, PhoneCallListInput.parse(input).numberId)),
  },
  {
    name: 'nessie_clients_phone_call_history_get', title: 'Read call history', effect: 'read',
    description: 'Read your call’s status and any assistant-generated text. Use a call ID from nessie_clients_phone_call_list.',
    inputSchema: call.shape,
    run: (context, input) => withCalls(context, 'clients_read', false, ({ deps }, { actor }) =>
      readPhoneHistory(deps.prisma, actor, call.parse(input).callId)),
  },
  {
    name: 'nessie_clients_phone_call_usage_get', title: 'Read team call usage', effect: 'read',
    description: 'Read monthly call usage and settled credits for a team you manage. Omit the month for the current UTC month.',
    inputSchema: PhoneCallUsageInput.shape,
    run: (context, input) => withCalls(context, 'clients_read', true, ({ deps }, { actor }) =>
      readTeamPhoneUsage(deps.prisma, actor, PhoneCallUsageInput.parse(input).month)),
  },
  {
    name: 'nessie_clients_phone_call_place', title: 'Place a prepaid phone call', effect: 'write', openWorld: true,
    description: 'Call a same-country E.164 number using a voice-enabled number from nessie_clients_sms_team_numbers, its responder and prepaid credit. Keep the same key when retrying.',
    inputSchema: PhoneCallPlaceInput.shape,
    run: (context, input) => withCalls(context, 'clients_send', true, ({ deps, sms, resolveTelephoneModel }, { actor }) => {
      if (!resolveTelephoneModel) throw new SmsDomainError('VOICE_UNAVAILABLE', 503)
      const body = PhoneCallPlaceInput.parse(input)
      return dispatchCall(() => placePhoneCall(deps, sms, resolveTelephoneModel, actor, body), 'VOICE_UNAVAILABLE')
    }),
  },
  {
    name: 'nessie_clients_phone_call_control', title: 'End or transfer a connected phone call', effect: 'write', openWorld: true,
    description: 'Control a connected call in this team: `action` end (`clients_write`) or transfer (`clients_send`; requires destination number and idempotency key).',
    inputSchema: {
      action: CallControlActionSchema,
      ...call.shape,
      to: PhoneCallTransferInput.shape.to.optional(),
      idempotencyKey: PhoneCallTransferInput.shape.idempotencyKey.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, input.action === 'transfer' ? 'clients_send' : 'clients_write')
      const action = CallControlActionSchema.parse(input.action)
      if (action === 'end') {
        return withCalls(context, 'clients_write', true, ({ deps, sms }, { actor }) =>
          endPhoneCall(deps, sms, actor, call.parse({ callId: input.callId }).callId))
      }
      return withCalls(context, 'clients_send', true, ({ deps, sms }, { actor }) => {
        const { callId, ...body } = transfer.strip().parse(input)
        return dispatchCall(() => transferPhoneCall(deps, sms, actor, callId, body), 'VOICE_TRANSFER_UNAVAILABLE')
      })
    },
  },
]
