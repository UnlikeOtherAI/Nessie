import type { SectionSkill } from './skill.js'

export const clientsPhoneSkill: SectionSkill = {
  id: 'clients-phone',
  section: 'clients-phone',
  title: 'Clients · Phone',
  when: 'Apply for and buy phone numbers, set their responders, place and transfer calls, keep the person’s number.',
  scopes: { read: ['clients_read'], change: ['clients_send', 'clients_write'] },
  things: [
    'application `applicationId` ← nessie_clients_sms_application_start, nessie_clients_sms_directory',
    'business `businessId` ← nessie_clients_sms_directory, nessie_clients_sms_register_lookup',
    'price quote `quoteId` ← nessie_clients_sms_inventory',
    'business address `addressId` ← nessie_clients_sms_application_address_create',
    'checkout `operationId` ← nessie_clients_sms_number_purchase',
    'team number `numberId` ← nessie_clients_sms_team_numbers',
    'responder `agentId` ← nessie_clients_sms_number_get (mode agent_candidates)',
    'call `callId` ← nessie_clients_phone_call_list, nessie_clients_phone_call_place',
  ],
  rules: [
    'Spending and calls need `clients_send`: buying a number, prepaid credits, placing and transferring calls, '
      + 'and sending a verification code.',
    'Payment is the person’s: nessie_clients_sms_number_purchase opens a checkout for them, after they choose the '
      + 'exact number and accept its monthly price.',
    'Carrier identity verification is the person’s: they open the address '
      + 'nessie_clients_sms_application_action (`action` verification_start) returns.',
    'The person enters a telephone verification code in Your settings › Profile.',
    'Retry a paid or carrier step with the same `idempotencyKey`. nessie_clients_sms_number_update (`action` release) '
      + 'returns a number to the carrier and ends billing (delete runner).',
  ],
  elsewhere: [
    { section: 'clients-inbox', for: 'Text conversations on these numbers' },
    { section: 'agents', for: 'The agents that answer' },
  ],
  toolSetHash: '8f6a0462ff383113',
}
