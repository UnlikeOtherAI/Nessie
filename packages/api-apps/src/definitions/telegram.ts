import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppProperty } from '../property.js'

/**
 * Telegram, as a bot (https://core.telegram.org/bots/api). Every request goes
 * to `https://api.telegram.org/bot<token>/<method>`, so the token travels in
 * the address and never appears in anything Nessie shows or records.
 */

const chatId = (where: 'query' | 'body', description: string): ApiAppProperty => ({
  type: 'string', in: where, required: true, minLength: 1, maxLength: 33,
  pattern: '^(-?[0-9]{1,20}|@[A-Za-z0-9_]{4,32})$', description,
})

export const telegram = {
  slug: 'telegram',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-00000000000b',
  name: 'Telegram',
  vendor: 'Telegram',
  website: 'https://telegram.org',
  documentation: 'https://core.telegram.org/bots/api',
  categories: ['communication'],
  listing: {
    shortDescription: 'Let your agents read messages sent to your Telegram bot and post as the bot.',
    longDescription: 'Connect a Telegram bot token. Your agents can see the bot\'s profile, read the messages and '
      + 'other updates waiting for the bot, and look up a chat. They can send a message as the bot, and each message is '
      + 'sent only after you approve it. A bot that delivers its updates to a webhook cannot be read this way.',
    tags: ['chat', 'messages', 'bot', 'messenger'],
    aliases: ['telegram', 'telegram bot', 'telegram messenger'],
  },
  auth: { method: 'path_token', segmentPrefix: 'bot' },
  baseUrl: 'https://api.telegram.org',
  operations: [
    {
      name: 'bot_get', title: 'Read the bot\'s profile', effect: 'read', method: 'GET', path: '/getMe',
      description: 'Read the bot this connection uses: its id, name and username.',
      input: {},
    },
    {
      name: 'updates_list', title: 'Read waiting updates', effect: 'read', method: 'GET', path: '/getUpdates',
      description: 'Read the updates waiting for the bot, such as messages people sent it, oldest first. Telegram '
        + 'keeps an update for 24 hours until it is confirmed; this read does not confirm any, so the same updates can '
        + 'come back. It fails while the bot has a webhook set.',
      input: {
        limit: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
          description: 'How many updates to return, 1 to 100. Defaults to 100.' },
      },
    },
    {
      name: 'chat_get', title: 'Read a chat', effect: 'read', method: 'GET', path: '/getChat',
      description: 'Read a Telegram chat the bot is in: its type, title or name, and description.',
      input: { chat_id: chatId('query', 'Id of the chat, or the @username of a public channel or supergroup.') },
    },
    {
      name: 'message_send', title: 'Send a message', effect: 'write', method: 'POST', path: '/sendMessage',
      description: 'Send a text message to a Telegram chat as the bot. The person is asked to approve each message '
        + 'first.',
      input: {
        chat_id: chatId('body', 'Id of the chat to send to, or the @username of a channel.'),
        text: { type: 'string', in: 'body', required: true, minLength: 1, maxLength: 4096,
          description: 'Text of the message, 1 to 4096 characters, sent as plain text.' },
        message_thread_id: { type: 'integer', in: 'body', required: false, minimum: 1, maximum: 2_147_483_647,
          description: 'Id of the topic to send to, in a forum supergroup.' },
        disable_notification: { type: 'boolean', in: 'body', required: false,
          description: 'Deliver the message silently, without a notification sound.' },
      },
    },
  ],
  check: { operation: 'bot_get', arguments: {} },
} satisfies ApiAppDefinitionInput
