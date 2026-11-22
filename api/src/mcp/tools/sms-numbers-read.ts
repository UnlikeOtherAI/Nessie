import { SmsDigits } from '@nessie/team-admin'
import { z } from 'zod'
import {
  lookupSmsBusinessRegister, readSmsAdminDirectory, readSmsCountries, readSmsEligibility, readSmsInventory,
  readSmsStatus, readSmsTeamDirectory,
} from '../../services/comms/sms-administration-reads.js'
import type { McpToolDefinition } from '../tool-context.js'
import { configuredSms, selectedSmsTeam, smsAdminTool, smsTool } from './sms-tool.js'

const read = { effect: 'read', scope: 'clients_read' } as const
const country = z.string().regex(/^[A-Z]{2}$/)

export const smsNumberReadTools = (): McpToolDefinition[] => [
  smsTool({
    ...read, name: 'status', title: 'Check SMS number setup', openWorld: true,
    description: 'Check whether this server supports SMS number setup, price quotes, and hosted identity verification.',
  }, {}, (context, _, deps) => readSmsStatus(deps, context.clients?.send.sms ?? null, context.actorContext)),
  smsAdminTool({
    ...read, name: 'directory', title: 'Read the SMS acquisition directory', openWorld: true,
    description: 'List the organization’s legal businesses and applications, unallocated numbers, and numbers assigned '
      + 'to the selected team. Read application requirements, current revisions, and pending payments here.',
  }, {}, (_, { sms, actor, context, deps, teamId }) =>
    readSmsAdminDirectory(deps, sms, context.actorContext, actor, teamId)),
  smsTool({
    ...read, name: 'team_numbers', title: 'List the selected team’s SMS numbers', openWorld: true,
    description: 'List numbers assigned to the selected team and whether the person can manage them.',
  }, {}, (context, _, deps) =>
    readSmsTeamDirectory(deps, configuredSms(context), context.actorContext, selectedSmsTeam(context))),
  smsAdminTool({
    ...read, name: 'countries', title: 'List SMS numbering countries', openWorld: true,
    description: 'List countries offering SMS-capable mobile numbers. Check a country with nessie_clients_sms_eligibility.',
  }, {}, (_, { sms }) => readSmsCountries(sms)),
  smsAdminTool({
    ...read, name: 'eligibility', title: 'Check SMS country eligibility', openWorld: true,
    description: 'Read the current carrier requirements for a two-letter country code from nessie_clients_sms_countries.',
  }, { country }, (input, { sms }) => readSmsEligibility(sms, input.country)),
  smsAdminTool({
    ...read, name: 'register_lookup', title: 'Look up a legal business', openWorld: true,
    description: 'Look up a registration number in the country’s official business register to prefill an SMS application.',
  }, { country, number: z.string().trim().min(1).max(32) }, (input, { sms }) =>
    lookupSmsBusinessRegister(sms, input.country, input.number)),
  smsAdminTool({
    ...read, name: 'inventory', title: 'Find SMS numbers and prices', openWorld: true,
    description: 'Find available mobile numbers and final customer prices for an application from '
      + 'nessie_clients_sms_directory. Set allowCalls to false for SMS-only number setup.',
  }, { applicationId: z.string().uuid(), digits: SmsDigits.optional(), allowCalls: z.boolean().optional() },
  (input, { sms, actor }) =>
    readSmsInventory(sms, actor, input.applicationId, input.digits, input.allowCalls !== false)),
]
