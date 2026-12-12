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
const cursor = z.string().min(1).max(2048).optional()
const NumberReadModeSchema = z.enum(['agent_candidates', 'owner_candidates', 'prepaid'])
const NumberAssignmentActionSchema = z.enum(['sms_agent', 'voice_agent', 'owner'])
const NumberPrepaidActionSchema = z.enum(['set', 'reconcile'])

export const smsNumberAgentTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_sms_number_get', title: 'Read SMS responder candidates or prepaid credits', effect: 'read', openWorld: true,
    description: 'Read management details for an SMS number you manage: `mode` agent_candidates (eligible text/call agents), '
      + 'owner_candidates (active members who can own the number; supports `cursor`), or prepaid (incoming credits set aside, outgoing grant and charge recovery).',
    inputSchema: { ...identifier, mode: NumberReadModeSchema, cursor },
    run: (context, input) => withManagedNumber<unknown>(context, input.numberId, 'clients_read', (deps, selected) => {
      const mode = NumberReadModeSchema.parse(input.mode)
      if (mode === 'agent_candidates') return smsNumberGetAgentCandidates(deps, selected)
      if (mode === 'owner_candidates') return smsNumberGetOwnerCandidates(deps, selected, cursor.parse(input.cursor))
      return smsNumberGetPrepaid(deps, selected)
    }),
  },
  {
    name: 'nessie_clients_sms_number_assignment_set', title: 'Assign SMS responder, call responder or personal owner', effect: 'write', openWorld: true,
    description: 'Assign a responder or owner on a managed number using its current `revision`: `action` sms_agent (`agentId`, `mode`: on_request|draft|auto, optional `prepaidConsent` — true also requires `clients_send`), '
      + 'voice_agent (`agentId` or null, `allowed`), or owner (`ownerSubject` or null; reassigning turns calling off).',
    inputSchema: {
      action: NumberAssignmentActionSchema,
      ...identifier,
      revision: z.number().int().nonnegative(),
      agentId: z.string().uuid().nullable().optional(),
      mode: SmsNumberSetAgentInput.shape.mode.optional(),
      prepaidConsent: SmsNumberSetAgentInput.shape.prepaidConsent,
      allowed: SmsNumberVoiceAgentFields.allowed.optional(),
      ownerSubject: SmsNumberSetOwnerInput.shape.ownerSubject.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      if (input.action === 'sms_agent' && input.prepaidConsent === true) requireScope(context.scopes, 'clients_send')
      const action = NumberAssignmentActionSchema.parse(input.action)
      return withManagedNumber(context, input.numberId, 'clients_write', async (deps, selected, sms) => {
        if (action === 'sms_agent') {
          const admitted = await admitClientsPerson(context)
          if ('code' in admitted) return admitted
          return smsNumberSetAgent(deps, { ...selected, actor: admitted.actor },
            SmsNumberSetAgentInput.strip().parse(input))
        }
        if (action === 'voice_agent') {
          const parsed = SmsNumberSetVoiceAgentInput.safeParse({
            revision: input.revision, agentId: input.agentId, allowed: input.allowed,
          })
          if (!parsed.success) throw new SmsDomainError('INVALID_VOICE_DESTINATION', 400)
          return smsNumberSetVoiceAgent(deps, selected, sms, parsed.data)
        }
        return smsNumberSetOwner(deps, selected, sms, SmsNumberSetOwnerInput.strip().parse(input))
      }, action === 'sms_agent' && input.prepaidConsent === true)
    },
  },
  {
    name: 'nessie_clients_sms_number_prepaid_write', title: 'Set aside or reconcile prepaid SMS credits', effect: 'write', openWorld: true,
    description: 'Manage prepaid credits for a managed SMS number: `action` set (set aside incoming credits or authorize the responder; keep the same `idempotencyKey` on retry; requires `clients_send` except when revoking both) '
      + 'or reconcile (reconcile pending incoming SMS charges against provider receipts; requires `clients_send`).',
    inputSchema: {
      action: NumberPrepaidActionSchema,
      ...identifier,
      revision: SmsPrepaidConsentSchema.shape.revision.optional(),
      idempotencyKey: SmsPrepaidConsentSchema.shape.idempotencyKey.optional(),
      reserveCredits: SmsPrepaidConsentSchema.shape.reserveCredits.optional(),
      authorizeAgent: SmsPrepaidConsentSchema.shape.authorizeAgent.optional(),
    },
    run: async (context, input) => {
      const scope = input.action === 'reconcile' || !(input.authorizeAgent === false && input.reserveCredits === null)
        ? 'clients_send' : 'clients_write'
      requireScope(context.scopes, scope)
      const action = NumberPrepaidActionSchema.parse(input.action)
      if (action === 'reconcile') {
        return withManagedNumber(context, input.numberId, 'clients_send', smsNumberReconcilePrepaid)
      }
      return withManagedNumber(context, input.numberId, scope, (deps, selected) =>
        smsNumberSetPrepaid(deps, selected, SmsPrepaidConsentSchema.strip().parse(input)))
    },
  },
]
