import { SmsDomainError, type CommsSmsRuntime } from '@nessie/team-admin'
import { z } from 'zod'
import type { RouteDeps } from '../../routes/types.js'
import {
  readManagedSmsNumber, SmsNumberSetVoiceAgentInput, SmsNumberVoiceAgentFields,
  SmsNumberSetOwnerInput, SmsNumberSetAgentInput,
  smsNumberGetAgentCandidates, smsNumberSetVoiceAgent, smsNumberSetOwner, smsNumberSetPrepaid,
  smsNumberGetOwnerCandidates, smsNumberGetPrepaid, smsNumberReconcilePrepaid, smsNumberSetAgent,
} from '../../services/comms/sms-number-management.js'
import { SmsPrepaidConsentSchema } from '../../services/comms/sms-prepaid-consent.js'
import { SmsNumberId } from '../../services/comms/sms-number-settings.js'
import { clientsCall, CLIENTS_UNAVAILABLE } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { admitClientsPerson } from './clients-person.js'

type ManagedNumber = NonNullable<Awaited<ReturnType<typeof readManagedSmsNumber>>>

const withManagedNumber = async <T>(context: McpToolContext, numberId: unknown,
  scope: 'clients_read' | 'clients_write' | 'clients_send',
  work: (deps: RouteDeps, selected: ManagedNumber, sms: CommsSmsRuntime) => Promise<T>,
  paid = false) => {
  requireScope(context.scopes, scope)
  if (paid) requireScope(context.scopes, 'clients_send')
  const runtime = context.clients?.numberAdministration
  if (!runtime) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => {
    const actor = context.actorContext
    const teamId = actor.tenant.teamId
    if (actor.actor.actorType !== 'user') throw new SmsDomainError('FORBIDDEN', 403)
    if (!teamId) throw new SmsDomainError('NOT_FOUND', 404)
    const selected = await readManagedSmsNumber(runtime.deps, actor, { teamId, id: SmsNumberId.parse(numberId) })
    if (!selected) throw new SmsDomainError('NOT_FOUND', 404)
    if (!runtime.sms) throw new SmsDomainError('SMS_NOT_CONFIGURED', 503)
    return work(runtime.deps, selected, runtime.sms)
  })
}

const identifier = { numberId: SmsNumberId.describe('A number ID from the SMS directory for this team.') }
const setAgent = SmsNumberSetAgentInput.extend(identifier)
const setOwner = SmsNumberSetOwnerInput.extend(identifier)
const setPrepaid = SmsPrepaidConsentSchema.extend(identifier)
const cursor = z.string().min(1).max(2048).optional()

export const smsNumberAgentTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_sms_number_agent_candidates_list', title: 'List SMS responder candidates', effect: 'read',
    description: 'List agents eligible to answer texts or calls for a number you manage in this team.',
    inputSchema: identifier,
    run: (context, input) => withManagedNumber(context, input.numberId, 'clients_read', smsNumberGetAgentCandidates),
  },
  {
    name: 'nessie_clients_sms_number_agent_set', title: 'Set the SMS responder', effect: 'write', openWorld: true,
    description: 'Assign or clear the agent that answers texts. Call nessie_clients_sms_number_agent_candidates_list first and use the current number revision. Authorizing the agent to use prepaid credits also requires clients_send.',
    inputSchema: setAgent.shape,
    run: async (context, input) => {
      return withManagedNumber(context, input.numberId, 'clients_write', async (deps, selected) => {
        const admitted = await admitClientsPerson(context)
        if ('code' in admitted) return admitted
        return smsNumberSetAgent(deps, { ...selected, actor: admitted.actor },
          SmsNumberSetAgentInput.strip().parse(input))
      }, input.prepaidConsent === true)
    },
  },
  {
    name: 'nessie_clients_sms_number_voice_agent_set', title: 'Set the call responder', effect: 'write', openWorld: true,
    description: 'Set the agent that answers calls or turn calling off. Call nessie_clients_sms_number_agent_candidates_list first and use the current number revision. When turning calling off, pass a null agent ID.',
    inputSchema: { ...identifier, ...SmsNumberVoiceAgentFields },
    run: (context, input) => withManagedNumber(context, input.numberId, 'clients_write', (deps, selected, sms) => {
      const { revision, agentId, allowed } = input
      const parsed = SmsNumberSetVoiceAgentInput.safeParse({ revision, agentId, allowed })
      if (!parsed.success) throw new SmsDomainError('INVALID_VOICE_DESTINATION', 400)
      return smsNumberSetVoiceAgent(deps, selected, sms, parsed.data)
    }),
  },
  {
    name: 'nessie_clients_sms_number_owner_candidates_list', title: 'List personal number owners', effect: 'read', openWorld: true,
    description: 'List active members who can own a number you manage. Use nextCursor for another page and use the selected member’s subject in nessie_clients_sms_number_owner_set.',
    inputSchema: { ...identifier, cursor },
    run: (context, input) => withManagedNumber(context, input.numberId, 'clients_read', (deps, selected) =>
      smsNumberGetOwnerCandidates(deps, selected, cursor.parse(input.cursor))),
  },
  {
    name: 'nessie_clients_sms_number_owner_set', title: 'Set a personal number’s owner', effect: 'write', openWorld: true,
    description: 'Set or clear the personal owner using the current number revision. Find the member’s subject with nessie_clients_sms_number_owner_candidates_list. Reassigning the number turns calling off.',
    inputSchema: setOwner.shape,
    run: (context, input) => withManagedNumber(context, input.numberId, 'clients_write', (deps, selected, sms) =>
      smsNumberSetOwner(deps, selected, sms, SmsNumberSetOwnerInput.strip().parse(input))),
  },
  {
    name: 'nessie_clients_sms_number_prepaid_set', title: 'Set aside prepaid SMS credits', effect: 'write', openWorld: true,
    description: 'Set aside existing team credits for incoming texts or authorize the responder to use prepaid credit. Use the current number revision and keep the same key when retrying.',
    inputSchema: setPrepaid.shape,
    run: (context, input) => {
      const scope = input.authorizeAgent === false && input.reserveCredits === null ? 'clients_write' : 'clients_send'
      return withManagedNumber(context, input.numberId, scope, (deps, selected) =>
        smsNumberSetPrepaid(deps, selected, SmsPrepaidConsentSchema.strip().parse(input)))
    },
  },
  {
    name: 'nessie_clients_sms_number_prepaid_get', title: 'Check prepaid SMS credits', effect: 'read', openWorld: true,
    description: 'Read the incoming credits set aside, the outgoing grant and the state of incoming charge recovery.',
    inputSchema: identifier,
    run: (context, input) => withManagedNumber(context, input.numberId, 'clients_read', smsNumberGetPrepaid),
  },
  {
    name: 'nessie_clients_sms_number_prepaid_reconcile', title: 'Reconcile prepaid SMS charges', effect: 'write', openWorld: true,
    description: 'Reconcile and settle pending incoming SMS charges against provider-backed receipts. Call nessie_clients_sms_number_prepaid_get to see what remains.',
    inputSchema: identifier,
    run: (context, input) => withManagedNumber(context, input.numberId, 'clients_send', smsNumberReconcilePrepaid),
  },
]
