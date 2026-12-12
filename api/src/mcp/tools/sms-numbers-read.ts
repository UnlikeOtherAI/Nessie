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

const TeamNumbersModeSchema = z.enum(['numbers', 'status'])
const CountriesModeSchema = z.enum(['offers', 'eligibility'])

export const smsNumberReadTools = (): McpToolDefinition[] => [
  smsAdminTool({
    ...read, name: 'directory', title: 'Read the SMS acquisition directory', openWorld: true,
    description: 'List the organization’s legal businesses and applications, unallocated numbers, and numbers assigned '
      + 'to the selected team. Read application requirements, current revisions, and pending payments here.',
  }, {}, (_, { sms, actor, context, deps, teamId }) =>
    readSmsAdminDirectory(deps, sms, context.actorContext, actor, teamId)),
  smsTool({
    ...read, name: 'team_numbers', title: 'List team SMS numbers or check server SMS status', openWorld: true,
    description: 'List numbers assigned to the selected team (`mode`: numbers, default) and whether you can manage them, '
      + 'or check whether this server supports SMS setup, price quotes and hosted verification (`mode`: status).',
  }, { mode: TeamNumbersModeSchema.optional() }, (context, input, deps) => input.mode === 'status'
    ? readSmsStatus(deps, context.clients?.send.sms ?? null, context.actorContext)
    : readSmsTeamDirectory(deps, configuredSms(context), context.actorContext, selectedSmsTeam(context))),
  smsAdminTool({
    ...read, name: 'countries', title: 'Find phone numbers or requirements by country', openWorld: true,
    description: 'List supported countries (`mode`: offers, default; pass `country` for current numbers, rental types, '
      + 'capabilities and address rules) or check business requirements (`mode`: eligibility; requires `country`, optional `numberType`, default mobile).',
  }, {
    mode: CountriesModeSchema.optional(),
    country: country.optional(),
    numberType: PhoneNumberType.optional(),
  }, async (input, { sms }) => {
    if (input.mode === 'eligibility') {
      if (!input.country) return { code: 'INVALID_INPUT', error: 'Supply country when mode is eligibility.' }
      return readSmsEligibility(sms, input.country, input.numberType)
    }
    return input.country ? phoneOffersForCountry(sms.provider, input.country) : readSmsCountries(sms)
  }),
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
