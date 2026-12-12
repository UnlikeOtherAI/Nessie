import { SmsE164 } from '@nessie/team-admin'
import { z } from 'zod'
import { acquireSmsNumber, actOnSmsPayment } from '../../services/comms/sms-administration-payments.js'
import type { McpToolDefinition } from '../tool-context.js'
import { smsAdminTool } from './sms-tool.js'

const operationId = z.string().uuid().describe('The operation ID returned by nessie_clients_sms_number_purchase.')
const spending = { effect: 'write', scope: 'clients_send', openWorld: true } as const

export const smsPurchaseTools = (): McpToolDefinition[] => [
  smsAdminTool({
    ...spending, name: 'number_purchase', title: 'Open checkout for a phone number',
    description: 'Open checkout after the person chooses the exact number and accepts the current monthly price '
      + 'from nessie_clients_sms_inventory. Use the same approved application and pass the required text and '
      + 'call capabilities. Give the person the checkout link and reuse the key for retries of this purchase.',
  }, {
    applicationId: z.string().uuid(), number: SmsE164, name: z.string().trim().min(1).max(120),
    description: z.string().max(1000), quoteId: z.string().min(1), addressId: z.string().uuid().nullable(),
    idempotencyKey: z.string().uuid(),
    requireSms: z.boolean().optional().describe('Require texting. Defaults to true. Set false for a voice-only number.'),
    requireVoice: z.boolean().optional().describe('Require call capability for this purchase.'),
    allowCalls: z.boolean().optional().describe('Enable calls on the number. Defaults to false.'),
  }, (input, { sms, actor, teamId }) => acquireSmsNumber(sms, actor, input, teamId)),
  smsAdminTool({
    name: 'payment_status', title: 'Check SMS checkout status', effect: 'read', scope: 'clients_read', openWorld: true,
    description: 'Check payment for the operation from nessie_clients_sms_number_purchase. '
      + 'Returns the current checkout address when available.',
  }, { operationId }, (input, { sms, actor, teamId }) =>
    actOnSmsPayment(sms, actor, input.operationId, 'payment-status', teamId)),
  smsAdminTool({
    ...spending, name: 'payment_continue', title: 'Continue an SMS number purchase',
    description: 'Continue the same purchase after checking nessie_clients_sms_payment_status. '
      + 'Returns a checkout address if the person still needs to pay. Acquisition requires verified payment.',
  }, { operationId }, (input, { sms, actor, teamId }) =>
    actOnSmsPayment(sms, actor, input.operationId, 'continue', teamId)),
  smsAdminTool({
    name: 'payment_cancel', title: 'Cancel an SMS checkout', effect: 'write', scope: 'clients_write', openWorld: true,
    description: 'Cancel the checkout for the operation from nessie_clients_sms_number_purchase. '
      + 'Read nessie_clients_sms_payment_status before choosing another number.',
  }, { operationId }, (input, { sms, actor, teamId }) =>
    actOnSmsPayment(sms, actor, input.operationId, 'cancel-payment', teamId)),
]
