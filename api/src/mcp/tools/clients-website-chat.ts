import {
  buildWebsiteChatSnippet,
  WebsiteChatCreateInputSchema,
  WebsiteChatRemoveInputSchema,
  WebsiteChatWidgetPatchSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { PublicOriginConfigError } from '../../lib/public-origin.js'
import { createWebsiteChatAccess, websiteChatRefusal,
  type ManagedWebsiteChat } from '../../services/comms/website-chat/access.js'
import { NOT_IN_CLIENTS, clientsCall } from '../clients-runtime.js'
import { marketingActor } from './clients-newsletter-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const endpointId = z.string().uuid()
  .describe('A website chat channel id from nessie_clients_channel_list or nessie_clients_website_chat_create.')

const withWebsiteChat = async <T>(
  context: McpToolContext,
  scope: 'clients_read' | 'clients_write',
  work: (access: ReturnType<typeof createWebsiteChatAccess>, actor: McpToolContext['actorContext']) => Promise<T>,
) => {
  requireScope(context.scopes, scope)
  const { prisma, knowledge, fileService } = context

  return clientsCall(async () => {
    try {
      const actor = await marketingActor(context)
      if (!actor) return NOT_IN_CLIENTS
      return await work(createWebsiteChatAccess({
        prisma, knowledge: knowledge ?? undefined, fileService: fileService ?? undefined,
      }), actor)
    } catch (error) {
      const { code, error: message, details } = websiteChatRefusal(error)
      return { code, error: message, ...(details ? { details } : {}) }
    }
  })
}

const withManagedChat = <T>(
  context: McpToolContext,
  scope: 'clients_read' | 'clients_write',
  id: unknown,
  work: (chat: ManagedWebsiteChat) => Promise<T>,
) => withWebsiteChat(context, scope, async (access, actor) =>
  work(await access.managed(actor, endpointId.parse(id))))

const publicOrigin = (context: McpToolContext) => () => {
  if (!context.publicOrigin) throw new PublicOriginConfigError('Missing public API origin')
  return context.publicOrigin
}

export const clientsWebsiteChatTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_website_chat_create', title: 'Create a website chat', effect: 'write',
    description: 'Create a website chat in the selected team as a member of that team. '
      + 'Pass the channel name and optionally its first allowed hostname, then use nessie_clients_website_chat_get to read the embed snippet.',
    inputSchema: WebsiteChatCreateInputSchema.shape,
    run: (context, input) => withWebsiteChat(context, 'clients_write', (access, actor) => {
      const create = access.creator(actor)
      return create(WebsiteChatCreateInputSchema.parse(input))
    }),
  },
  {
    name: 'nessie_clients_website_chat_get', title: 'Read a website chat', effect: 'read',
    description: 'Read the settings, revision, public key and HTML embed snippet for a website chat you manage. '
      + 'The install status includes the last website the widget loaded on and the last refused origin.',
    inputSchema: { endpointId },
    run: (context, input) => withManagedChat(context, 'clients_read', input.endpointId, async (chat) => {
      const widget = await chat.read(publicOrigin(context))
      return { ...widget, snippet: buildWebsiteChatSnippet(widget.scriptUrl, widget.key) }
    }),
  },
  {
    name: 'nessie_clients_website_chat_update', title: 'Update a website chat', effect: 'write',
    description: 'Update a website chat you manage using the revision from nessie_clients_website_chat_get. '
      + 'Pass changed settings in the patch and use nessie_clients_website_chat_folder_candidates for answer folder IDs.',
    inputSchema: {
      endpointId,
      patch: WebsiteChatWidgetPatchSchema.describe(
        'The current revision and changes to the name, appearance and translations, intake, answer folders or limits. '
        + 'To add a refused hostname, append it to the current allowedDomains list without the scheme or port. '
        + 'The limits include hiddenOnWebsites and autoRepliesPaused.',
      ),
    },
    run: (context, input) => withManagedChat(context, 'clients_write', input.endpointId, (chat) =>
      chat.update(WebsiteChatWidgetPatchSchema.parse(input.patch), publicOrigin(context))),
  },
  {
    name: 'nessie_clients_website_chat_key_rotate', title: 'Rotate a website chat key', effect: 'delete',
    description: 'Replace the public key for a website chat you manage and return the new embed snippet. '
      + 'Existing embeds stop working until their snippets are replaced.',
    inputSchema: { endpointId },
    run: (context, input) => withManagedChat(context, 'clients_write', input.endpointId, async (chat) => {
      const rotated = await chat.rotateKey(publicOrigin(context))
      return { ...rotated, snippet: buildWebsiteChatSnippet(rotated.scriptUrl, rotated.key) }
    }),
  },
  {
    name: 'nessie_clients_website_chat_remove', title: 'Remove a website chat', effect: 'delete',
    description: 'Remove a website chat you manage from every website and keep its conversations in the Inbox. '
      + 'Set remove to true to confirm.',
    inputSchema: { endpointId, ...WebsiteChatRemoveInputSchema.shape },
    run: (context, input) => withManagedChat(context, 'clients_write', input.endpointId, (chat) => {
      WebsiteChatRemoveInputSchema.parse({ remove: input.remove })
      return chat.remove()
    }),
  },
  {
    name: 'nessie_clients_website_chat_folder_candidates', title: 'List website chat answer folders', effect: 'read',
    description: 'List the folders a website chat you manage may answer from. '
      + 'Use their IDs in answerSources with nessie_clients_website_chat_update.',
    inputSchema: { endpointId },
    run: (context, input) => withManagedChat(context, 'clients_read', input.endpointId, (chat) => chat.folderCandidates()),
  },
  {
    name: 'nessie_clients_website_chat_support_enable', title: 'Enable Support on a website chat', effect: 'write',
    description: 'Set the team’s Support agent to answer automatically on a website chat you manage. '
      + 'Choose the folders it can answer from with nessie_clients_website_chat_update.',
    inputSchema: { endpointId },
    run: (context, input) => withManagedChat(context, 'clients_write', input.endpointId, (chat) => chat.enableSupport()),
  },
]
