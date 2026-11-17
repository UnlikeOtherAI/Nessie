import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppProperty } from '../property.js'

/**
 * WhatsApp Business through Meta's WhatsApp Cloud API
 * (https://developers.facebook.com/documentation/business-messaging/whatsapp/overview),
 * on Graph API v27.0, the newest version on 4 November 2026
 * (https://developers.facebook.com/docs/graph-api/changelog). The credential
 * is a system user access token with the `whatsapp_business_messaging` and
 * `whatsapp_business_management` permissions
 * (https://developers.facebook.com/docs/whatsapp/business-management-api/get-started),
 * sent as `Authorization: Bearer <token>`.
 *
 * The person enters the phone number id the agent sends from and the WhatsApp
 * Business account id its templates belong to, both shown on the app's API
 * Setup page; no caller can name another number or account. Endpoints: the
 * phone number node (`GET /<phone-number-id>`), message templates
 * (`GET /<waba-id>/message_templates`) and messages
 * (`POST /<phone-number-id>/messages`,
 * https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages).
 * A free-form text reaches a person only inside the 24-hour customer service
 * window that their own last message opened; outside it only an approved
 * template can be sent (https://developers.facebook.com/docs/whatsapp/pricing).
 *
 * This app is separate from the Clients WhatsApp channel, which stays not
 * available yet (docs/standards/app-store.md).
 */

const recipient: ApiAppProperty = {
  type: 'string', in: 'body', path: 'to', required: true, minLength: 8, maxLength: 16, pattern: '^\\+[1-9][0-9]{6,14}$',
  description: 'The person\'s WhatsApp number with its country code, such as +420601234567.',
}

/** The values every message carries (Meta's send-message request). */
const message = (type: 'text' | 'template') =>
  ({ messaging_product: 'whatsapp', recipient_type: 'individual', type }) as const

export const whatsappBusiness = {
  slug: 'whatsapp-business',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000202',
  name: 'WhatsApp Business',
  vendor: 'Meta',
  website: 'https://business.whatsapp.com',
  documentation: 'https://developers.facebook.com/documentation/business-messaging/whatsapp/overview',
  categories: ['communication', 'customer_support'],
  listing: {
    shortDescription: 'Let your agents send WhatsApp messages from your business number and read its templates.',
    longDescription: 'Connect your WhatsApp Business number through Meta\'s Cloud API with a system user access '
      + 'token. Your agents can read the number\'s details and your message templates. They can send an approved '
      + 'template, or a text to someone who wrote to you in the last 24 hours, and each message goes only after you '
      + 'approve it. Meta charges your account for messages. This app does not add WhatsApp to Clients.',
    tags: ['whatsapp', 'messages', 'templates', 'customer messaging'],
    aliases: ['whatsapp', 'whatsapp business', 'whatsapp cloud api', 'whatsapp api'],
  },
  auth: { method: 'bearer' },
  connectionFields: [
    { key: 'phoneNumberId', kind: 'phone_number_id', pattern: '^[0-9]{5,20}$', example: '106540352242922',
      required: true },
    { key: 'businessAccountId', kind: 'account_id', pattern: '^[0-9]{5,20}$', example: '102290129340398',
      required: true },
  ],
  baseUrl: 'https://graph.facebook.com/v27.0',
  operations: [
    {
      name: 'phone_number_get', title: 'Read the business number', effect: 'read', method: 'GET',
      path: '/{phoneNumberId}',
      description: 'Read the connected WhatsApp business number: its display number, verified business name, '
        + 'quality rating, name review status and connection status.',
      input: {},
      fixed: { query: { fields: 'id,display_phone_number,verified_name,quality_rating,code_verification_status,'
        + 'name_status,status' } },
    },
    {
      name: 'templates_list', title: 'List message templates', effect: 'read', method: 'GET',
      path: '/{businessAccountId}/message_templates',
      description: 'List the WhatsApp Business account\'s message templates with each one\'s name, language, '
        + 'category, status and components. A body text such as "Hello {{1}}" needs one parameter per variable '
        + 'when it is sent. Only APPROVED templates can be sent. paging.cursors.after reads the next page.',
      input: {
        limit: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
          description: 'How many templates to return, 1 to 100.' },
        after: { type: 'string', in: 'query', required: false, minLength: 1, maxLength: 500,
          pattern: '^[A-Za-z0-9_=-]+$', description: 'The paging.cursors.after value from the previous page.' },
      },
      fixed: { query: { fields: 'id,name,language,status,category,components' } },
    },
    {
      name: 'template_send', title: 'Send a template message', effect: 'write', method: 'POST',
      path: '/{phoneNumberId}/messages',
      description: 'Send an approved message template to a WhatsApp number. Templates can start a conversation at '
        + 'any time. The person is asked to approve each message first, and Meta charges the account. Give one '
        + 'parameter per variable, in order, or by name for a template with named variables.',
      input: {
        to: recipient,
        template_name: { type: 'string', in: 'body', path: 'template.name', required: true, minLength: 1,
          maxLength: 512, pattern: '^[a-z0-9_]+$', description: 'The template\'s name, from templates_list.' },
        language_code: { type: 'string', in: 'body', path: 'template.language.code', required: true, minLength: 2,
          maxLength: 15, pattern: '^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,8})?$',
          description: 'The template\'s language code from templates_list, such as en_US or cs.' },
        components: {
          type: 'array', in: 'body', path: 'template.components', required: false, maxItems: 2,
          description: 'Values for the template\'s variables: one entry for the header and one for the body, '
            + 'each with its parameters. Leave out for a template without variables.',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', required: true, maxLength: 6, enum: ['header', 'body'],
                description: 'Which part of the template the parameters fill.' },
              parameters: {
                type: 'array', required: true, minItems: 1, maxItems: 20,
                description: 'The variables\' values, in order.',
                items: {
                  type: 'object',
                  properties: {
                    text: { type: 'string', required: true, minLength: 1, maxLength: 1024,
                      description: 'The value.' },
                    parameter_name: { type: 'string', required: false, minLength: 1, maxLength: 60,
                      pattern: '^[a-z0-9_]+$', description: 'The variable\'s name, for a template with named variables.' },
                  },
                  fixed: { type: 'text' },
                },
              },
            },
          },
        },
      },
      fixed: { body: message('template') },
    },
    {
      name: 'text_send', title: 'Send a text message', effect: 'write', method: 'POST',
      path: '/{phoneNumberId}/messages',
      description: 'Send a free-form text to a WhatsApp number. WhatsApp delivers it only inside the 24-hour customer '
        + 'service window that opens when that person last wrote to the business; outside it the message is not '
        + 'delivered, so send an approved template instead. The person is asked to approve each message first.',
      input: {
        to: recipient,
        text: { type: 'string', in: 'body', path: 'text.body', required: true, minLength: 1, maxLength: 4096,
          description: 'Text of the message.' },
        preview_url: { type: 'boolean', in: 'body', path: 'text.preview_url', required: false,
          description: 'Show a preview of the first link in the text.' },
      },
      fixed: { body: message('text') },
    },
  ],
  check: { operation: 'phone_number_get', arguments: {} },
} satisfies ApiAppDefinitionInput
