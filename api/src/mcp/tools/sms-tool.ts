import { SmsDomainError, type CommsSmsRuntime, type SmsActor } from '@nessie/team-admin'
import { z } from 'zod'
import { admitSmsAdministration, type SmsAuthorityDeps } from '../../services/comms/sms-authority.js'
import { UoaBillingError } from '../../services/uoa-billing-client.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

type SmsScope = 'clients_read' | 'clients_write' | 'clients_send'
type SmsToolDetails = Omit<McpToolDefinition, 'inputSchema' | 'run'> & {
  scope: SmsScope | ((raw: Record<string, unknown>) => SmsScope)
}

export const smsTool = <Input extends z.ZodRawShape>(
  { name, scope, ...details }: SmsToolDetails,
  inputSchema: Input,
  work: (context: McpToolContext, input: z.output<z.ZodObject<Input>>, deps: SmsAuthorityDeps) => Promise<unknown>,
): McpToolDefinition => ({
  ...details, name: `nessie_clients_sms_${name}`, inputSchema,
  run: async (context, raw) => {
    requireScope(context.scopes, typeof scope === 'function' ? scope(raw) : scope)
    const deps = context.clients?.smsAuthority
    if (!deps) return { code: 'CLIENTS_UNAVAILABLE', error: 'Clients is not available on this server.' }
    if (context.actorContext.actor.actorType !== 'user') return { code: 'FORBIDDEN', error: 'User actor required' }
    const input = z.object(inputSchema).strict().safeParse(raw)
    if (!input.success) return { code: 'INVALID_INPUT', error: 'Check the tool inputs.' }
    try {
      return await work(context, input.data, deps)
    } catch (error) {
      if (error instanceof SmsDomainError) return { code: error.code, error: error.message }
      if (error instanceof UoaBillingError) return { code: error.code, error: error.message }
      return { code: 'SMS_OPERATION_UNAVAILABLE', error: 'Phone number operation unavailable' }
    }
  },
})

export const configuredSms = (context: McpToolContext) => {
  const sms = context.clients?.send.sms
  if (!sms) throw new SmsDomainError('SMS_NOT_CONFIGURED', 503)
  return sms
}

export const selectedSmsTeam = (context: McpToolContext) => {
  const teamId = context.actorContext.tenant.teamId
  if (!teamId) throw new SmsDomainError('TEAM_REQUIRED')
  return teamId
}

type SmsAdminContext = {
  sms: CommsSmsRuntime
  actor: SmsActor
  context: McpToolContext
  deps: SmsAuthorityDeps
  teamId: string
}

export const smsAdminTool = <Input extends z.ZodRawShape>(
  details: SmsToolDetails,
  inputSchema: Input,
  work: (input: z.output<z.ZodObject<Input>>, admitted: SmsAdminContext) => Promise<unknown>,
) => smsTool(details, inputSchema, async (context, input, deps) => {
  const sms = configuredSms(context)
  const teamId = selectedSmsTeam(context)
  const actor = await admitSmsAdministration(deps, sms, context.actorContext)
  return work(input, { sms, actor, context, deps, teamId })
})
