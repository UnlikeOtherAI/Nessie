import { z } from 'zod'
import { withCrm } from './clients-crm-access.js'
import type { McpToolDefinition } from '../tool-context.js'

const id = z.string().uuid()
const Query = z.object({ status: z.enum(['pending', 'approved', 'rejected', 'expired']).optional(),
  cursor: z.string().max(2048).optional(), limit: z.number().int().min(1).max(100).optional() }).strict()

/** Existing native CRM decisions, never a general approval or an arbitrary native continuation endpoint. */
export const clientsCrmDecisionTools = (): McpToolDefinition[] => [
  { name: 'nessie_clients_crm_decision_list', title: 'Read native CRM decisions', effect: 'read',
    inputSchema: { query: Query.optional() },
    description: 'List visible native CRM confirmation/approval requests in this selected team. '
      + 'Reads no generic tool, publication or customer-send approvals.',
    run: (context, input) => withCrm(context, 'clients_read', crm =>
      crm.nativeDecisions.list(context.actorContext, Query.parse(input.query ?? {}))) },
  { name: 'nessie_clients_crm_decision_get', title: 'Read a native CRM decision', effect: 'read',
    inputSchema: { decisionId: id },
    description: 'Read one visible native CRM decision with its frozen argument summary and required approver. '
      + 'Opaque native request state remains server-only.',
    run: (context, input) => withCrm(context, 'clients_read', crm =>
      crm.nativeDecisions.get(context.actorContext, id.parse(input.decisionId))) },
  { name: 'nessie_clients_crm_decision_answer', title: 'Answer a native CRM decision', effect: 'write',
    inputSchema: { decisionId: id, resolution: z.enum(['approved', 'rejected']),
      note: z.string().max(2000).optional() },
    description: 'Answer only this exact native CRM request as the granting human, using canonical current '
      + 'visibility, UOA identity and role checks. Confirmation belongs to its original person; approval needs '
      + 'the required different admin/owner. No tool arguments or requestState can be substituted. '
      + 'This cannot answer a generic tool, publication or customer-send approval.',
    run: (context, input) => withCrm(context, 'clients_write', crm => crm.nativeDecisions.decide(
      context.actorContext, id.parse(input.decisionId), z.enum(['approved', 'rejected']).parse(input.resolution),
      z.string().max(2000).optional().parse(input.note))) },
]
