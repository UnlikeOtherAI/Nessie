import { PhoneNumberType } from '@nessie/schemas'
import { phoneOffersForCountry, SmsDigits } from '@nessie/team-admin'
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
    ...read, name: 'countries', title: 'Find phone numbers by country', openWorld: true,
    description: 'List supported countries. Supply a country code to see current numbers, rental types, text and '
      + 'call capabilities, and address requirements. An incomplete result means some stock could not be checked. '
      + 'Check business requirements separately with nessie_clients_sms_eligibility.',
  }, { country: country.optional() }, async (input, { sms }) => input.country
    ? phoneOffersForCountry(sms.provider, input.country) : readSmsCountries(sms)),
  smsAdminTool({
    ...read, name: 'eligibility', title: 'Check phone number requirements', openWorld: true,
    description: 'Read the current business requirements for the country and rental type found with '
      + 'nessie_clients_sms_countries. The default rental type is mobile.',
  }, { country, numberType: PhoneNumberType.optional() }, (input, { sms }) =>
    readSmsEligibility(sms, input.country, input.numberType)),
  smsAdminTool({
    ...read, name: 'register_lookup', title: 'Look up a legal business', openWorld: true,
    description: 'Look up a registration number in the country’s official business register to prefill an SMS application.',
  }, { country, number: z.string().trim().min(1).max(32) }, (input, { sms }) =>
    lookupSmsBusinessRegister(sms, input.country, input.number)),
  smsAdminTool({
    ...read, name: 'inventory', title: 'Find phone numbers and prices', openWorld: true,
    description: 'Find current stock and customer quotes for the application’s country and rental type. '
      + 'Use requireSms or requireVoice to show only numbers supporting the selected capabilities. '
      + 'Omit both to see all uses. An accepted monthly quote is required for checkout.',
  }, { applicationId: z.string().uuid(), digits: SmsDigits.optional(), requireSms: z.boolean().optional(),
    requireVoice: z.boolean().optional(), allowCalls: z.boolean().optional().describe('Legacy call-capability filter.') },
  async (input, { sms, actor }) => {
    const stock = await readSmsInventory(sms, actor, input.applicationId, input.digits,
      input.requireVoice === true || input.allowCalls === true)
    return input.requireSms ? { ...stock, numbers: stock.numbers.filter((number) => number.sms) } : stock
  }),
]
