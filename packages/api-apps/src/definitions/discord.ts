import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppProperty } from '../property.js'

/**
 * Discord, as a bot (https://docs.discord.com/developers/reference). The bot
 * token is sent as `Authorization: Bot <token>`, and Discord requires every
 * client to name itself in a `DiscordBot (url, version)` User-Agent.
 */

const snowflake = (where: 'path' | 'query', required: boolean, description: string): ApiAppProperty => ({
  type: 'string', in: where, required, minLength: 1, maxLength: 20, pattern: '^[0-9]{1,20}$', description,
})

export const discord = {
  slug: 'discord',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000008',
  name: 'Discord',
  vendor: 'Discord',
  website: 'https://discord.com',
  documentation: 'https://docs.discord.com/developers/reference',
  categories: ['communication'],
  listing: {
    shortDescription: 'Let your agents read Discord channels and post messages as your bot.',
    longDescription: 'Connect a Discord bot token. Your agents can list the servers the bot is in, see their '
      + 'channels and read recent messages. They can post a message to a channel as the bot, and each message is '
      + 'sent only after you approve it. A message never notifies anyone through a mention. Discord shows message text '
      + 'only if the bot has the Message Content intent.',
    tags: ['chat', 'community', 'messages', 'bot'],
    aliases: ['discord', 'discord bot', 'discord server'],
  },
  auth: { method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bot ' },
  baseUrl: 'https://discord.com/api/v10',
  headers: { 'User-Agent': 'DiscordBot (https://nessie.works, 1)' },
  operations: [
    {
      name: 'servers_list', title: 'List the bot\'s servers', effect: 'read', method: 'GET', path: '/users/@me/guilds',
      description: 'List the Discord servers the bot is a member of, with each server\'s id and name.',
      input: {
        before: snowflake('query', false, 'Only servers whose id is lower than this server id.'),
        after: snowflake('query', false, 'Only servers whose id is higher than this server id.'),
        limit: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 200,
          description: 'How many servers to return, 1 to 200. Defaults to 200.' },
        with_counts: { type: 'boolean', in: 'query', required: false,
          description: 'Also return each server\'s approximate member and online counts.' },
      },
    },
    {
      name: 'channels_list', title: 'List a server\'s channels', effect: 'read', method: 'GET',
      path: '/guilds/{server_id}/channels',
      description: 'List the channels in a Discord server that the bot can see, with each channel\'s id, name and type. '
        + 'Threads are not included.',
      input: { server_id: snowflake('path', true, 'Id of the server, from servers_list.') },
    },
    {
      name: 'messages_list', title: 'Read a channel\'s messages', effect: 'read', method: 'GET',
      path: '/channels/{channel_id}/messages',
      description: 'Read recent messages in a Discord channel, newest first, with each message\'s author, time and text. '
        + 'Use at most one of before, after and around.',
      input: {
        channel_id: snowflake('path', true, 'Id of the channel, from channels_list.'),
        before: snowflake('query', false, 'Only messages older than this message id.'),
        after: snowflake('query', false, 'Only messages newer than this message id.'),
        around: snowflake('query', false, 'Messages around this message id.'),
        limit: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
          description: 'How many messages to return, 1 to 100. Defaults to 50.' },
      },
    },
    {
      name: 'message_send', title: 'Post a message to a channel', effect: 'write', method: 'POST',
      path: '/channels/{channel_id}/messages',
      description: 'Post a message to a Discord channel as the bot. The person is asked to approve each message first. '
        + 'Mentions in the text notify nobody: not users, roles, @everyone or @here.',
      input: {
        channel_id: snowflake('path', true, 'Id of the channel to post in, from channels_list.'),
        content: { type: 'string', in: 'body', required: true, minLength: 1, maxLength: 2000,
          description: 'Text of the message, up to 2000 characters.' },
      },
      // An empty `parse` list turns off every mention type, so a message can never ping a role or @everyone
      // even when the bot holds the permission (docs.discord.com/developers/resources/message → Allowed Mentions).
      fixed: { body: { 'allowed_mentions.parse': [] } },
    },
  ],
  check: { operation: 'servers_list', arguments: { limit: 1 } },
} satisfies ApiAppDefinitionInput
