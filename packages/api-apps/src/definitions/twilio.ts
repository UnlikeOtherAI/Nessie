import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppProperty } from '../property.js'

/**
 * Twilio, on the person's own Twilio account (https://www.twilio.com/docs/usage/api).
 * Every resource lives under `https://api.twilio.com/2010-04-01/Accounts/<AccountSid>`,
 * and a request authenticates with HTTP Basic: the Account SID as the user
 * name and the Auth Token as the password
 * (https://www.twilio.com/docs/usage/requests-to-twilio). Twilio reads a
 * request body only as `application/x-www-form-urlencoded`, so the writes send
 * form fields, and the `.json` suffix asks for JSON back.
 *
 * Resources: Message (https://www.twilio.com/docs/messaging/api/message-resource),
 * Call (https://www.twilio.com/docs/voice/api/call-resource) and
 * IncomingPhoneNumber (https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource).
 *
 * This app is the person's own account. It never touches the Twilio account
 * Nessie itself uses for agent telephone calls and SMS numbers
 * (docs/standards/voice-calling.md), which keeps its own credentials.
 */

const E164 = '^\\+[1-9][0-9]{6,14}$'
const phone = (where: 'query' | 'body', param: string, required: boolean, description: string): ApiAppProperty =>
  where === 'body'
    ? { type: 'string', in: 'body', path: param, required, minLength: 8, maxLength: 16, pattern: E164, description }
    : { type: 'string', in: 'query', param, required, minLength: 8, maxLength: 16, pattern: E164, description }
const pageSize: ApiAppProperty = {
  type: 'integer', in: 'query', param: 'PageSize', required: false, minimum: 1, maximum: 100,
  description: 'How many to return, 1 to 100. Defaults to 50.',
}
const page: ApiAppProperty = {
  type: 'integer', in: 'query', param: 'Page', required: false, minimum: 0, maximum: 10_000,
  description: 'Page of results, counted from 0. Use together with page_token from the previous page.',
}
const pageToken: ApiAppProperty = {
  type: 'string', in: 'query', param: 'PageToken', required: false, minLength: 1, maxLength: 200,
  pattern: '^[A-Za-z0-9_-]+$',
  description: 'The PageToken value from the previous page\'s next_page_uri, to read the next page.',
}
const day = (param: string, description: string): ApiAppProperty => ({
  type: 'string', in: 'query', param, required: false, minLength: 10, maxLength: 10,
  pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', description,
})

export const twilio = {
  slug: 'twilio',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000201',
  name: 'Twilio',
  vendor: 'Twilio',
  website: 'https://www.twilio.com',
  documentation: 'https://www.twilio.com/docs/usage/api',
  categories: ['communication'],
  listing: {
    shortDescription: 'Let your agents read your Twilio messages, calls and numbers, send SMS and place calls.',
    longDescription: 'Connect your own Twilio account with its Account SID and Auth Token. Your agents can read the '
      + 'messages and calls on the account and list its phone numbers. They can send an SMS and place a call that '
      + 'follows the TwiML instructions at an address you give, and each one goes only after you approve it. Twilio '
      + 'charges your account for what is sent.',
    tags: ['sms', 'text messages', 'phone calls', 'voice', 'phone numbers'],
    aliases: ['twilio', 'twilio sms', 'twilio voice', 'send sms', 'text message'],
  },
  auth: { method: 'basic', username: { from: 'field', key: 'accountSid' }, password: { from: 'credential' } },
  connectionFields: [{
    key: 'accountSid', kind: 'account_id', pattern: '^AC[0-9a-fA-F]{32}$',
    example: 'AC0123456789abcdef0123456789abcdef', required: true,
  }],
  baseUrl: 'https://api.twilio.com/2010-04-01/Accounts/{accountSid}',
  operations: [
    {
      name: 'messages_list', title: 'List messages', effect: 'read', method: 'GET', path: '/Messages.json',
      description: 'List the SMS and MMS messages sent and received on the account, newest first, with each one\'s '
        + 'sid, sender, recipient, text, status, price and date. next_page_uri carries the PageToken for more.',
      input: {
        to: phone('query', 'To', false, 'Only messages sent to this number, in E.164 form such as +442071838750.'),
        from: phone('query', 'From', false, 'Only messages sent from this number, in E.164 form.'),
        date_sent: day('DateSent', 'Only messages sent on this day (YYYY-MM-DD, GMT).'),
        page_size: pageSize, page, page_token: pageToken,
      },
    },
    {
      name: 'calls_list', title: 'List calls', effect: 'read', method: 'GET', path: '/Calls.json',
      description: 'List the calls made and received on the account, newest first, with each one\'s sid, caller, '
        + 'callee, status, direction, duration, price and times. next_page_uri carries the PageToken for more.',
      input: {
        to: phone('query', 'To', false, 'Only calls to this number, in E.164 form.'),
        from: phone('query', 'From', false, 'Only calls from this number, in E.164 form.'),
        status: { type: 'string', in: 'query', param: 'Status', required: false, maxLength: 11,
          enum: ['queued', 'ringing', 'in-progress', 'canceled', 'completed', 'failed', 'busy', 'no-answer'],
          description: 'Only calls with this status.' },
        start_time: day('StartTime', 'Only calls that started on this day (YYYY-MM-DD, UTC).'),
        page_size: pageSize, page, page_token: pageToken,
      },
    },
    {
      name: 'phone_numbers_list', title: 'List the account\'s phone numbers', effect: 'read', method: 'GET',
      path: '/IncomingPhoneNumbers.json',
      description: 'List the phone numbers the account owns, with each one\'s sid, number, friendly name and whether '
        + 'it can send SMS, MMS and voice. Use one of them as the sender of a message or call.',
      input: {
        phone_number: { type: 'string', in: 'query', param: 'PhoneNumber', required: false, minLength: 1,
          maxLength: 16, pattern: '^\\+?[0-9*]{1,15}$',
          description: 'Only numbers that match: digits, with * standing for any one digit.' },
        friendly_name: { type: 'string', in: 'query', param: 'FriendlyName', required: false, minLength: 1,
          maxLength: 64, description: 'Only numbers with exactly this friendly name.' },
        page_size: pageSize, page, page_token: pageToken,
      },
    },
    {
      name: 'message_send', title: 'Send an SMS', effect: 'write', method: 'POST', path: '/Messages.json',
      description: 'Send an SMS from one of the account\'s numbers. The person is asked to approve each message '
        + 'first. Twilio charges the account; a text over 160 characters (70 with other alphabets) is billed as '
        + 'several parts. The answer has the message sid and its first status.',
      input: {
        to: phone('body', 'To', true, 'The recipient\'s number, in E.164 form such as +420601234567.'),
        from: phone('body', 'From', true, 'One of the account\'s numbers that can send SMS, from phone_numbers_list.'),
        body: { type: 'string', in: 'body', path: 'Body', required: true, minLength: 1, maxLength: 1600,
          description: 'Text of the message, up to 1600 characters.' },
      },
      bodyFormat: 'form',
    },
    {
      name: 'call_create', title: 'Place a call', effect: 'write', method: 'POST', path: '/Calls.json',
      description: 'Place a phone call from one of the account\'s numbers. When it is answered, Twilio fetches the '
        + 'TwiML instructions at twiml_url and follows them. The person is asked to approve each call first, and '
        + 'Twilio charges the account. The answer has the call sid and its first status.',
      input: {
        to: phone('body', 'To', true, 'The number to call, in E.164 form.'),
        from: phone('body', 'From', true, 'One of the account\'s numbers that can make voice calls, from '
          + 'phone_numbers_list.'),
        twiml_url: { type: 'string', in: 'body', path: 'Url', required: true, minLength: 9, maxLength: 2048,
          pattern: '^https://[^\\s]+$',
          description: 'HTTPS address that returns the TwiML instructions for the call.' },
      },
      bodyFormat: 'form',
    },
  ],
  check: { operation: 'phone_numbers_list', arguments: { page_size: 1 } },
} satisfies ApiAppDefinitionInput
