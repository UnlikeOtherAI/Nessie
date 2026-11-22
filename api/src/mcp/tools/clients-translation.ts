import {
  TranslateCommsMessageInputSchema,
  TranslateCommsReplyInputSchema,
  UpdateCommsContactLanguagePolicySchema,
  UpdateCommsConversationTranslationStateSchema,
  UpdateCommsTranslationSettingsSchema,
  UpdatePreferencesSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { readContactLanguagePolicy } from '../../services/comms/contacts/language-policy.js'
import { patchUserPreferences } from '../../services/user-preferences.js'
import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

const ClientsLanguagePreferencesSchema = UpdatePreferencesSchema.pick({
  clientsSpokenLanguages: true,
  clientsTranslationLanguage: true,
  clientsTranslationMode: true,
})
const ConversationIdSchema = z.string().uuid().describe('A conversation id from nessie_clients_conversation_get.')
const ContactIdSchema = z.string().uuid().describe('A contact id from nessie_clients_contact_get.')

const SetConversationSchema = UpdateCommsConversationTranslationStateSchema.innerType()
  .extend({ conversationId: ConversationIdSchema })
const SetContactPolicySchema = UpdateCommsContactLanguagePolicySchema.innerType()
  .extend({ contactId: ContactIdSchema })
const TranslateMessageSchema = TranslateCommsMessageInputSchema.extend({
  conversationId: ConversationIdSchema,
  messageId: z.string().uuid().describe('A message id from nessie_clients_conversation_get.'),
})
const TranslateReplySchema = TranslateCommsReplyInputSchema.extend({ conversationId: ConversationIdSchema })

const validationRefusal = (error: z.ZodError) =>
  ({ code: 'VALIDATION_ERROR', error: error.issues[0]?.message ?? 'Invalid translation settings.' })

const languagePreferences = (preferences: unknown) =>
  ClientsLanguagePreferencesSchema.safeParse(preferences).data ?? {}

export const clientsTranslationTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_translation_settings_get',
    title: 'Read team translation settings',
    effect: 'read',
    description: 'Read the selected team’s translation switch, model level and revision. '
      + 'Team administrators also get the available levels.',
    inputSchema: {},
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      const translation = context.clients?.translation
      if (!translation) return CLIENTS_UNAVAILABLE
      return clientsCall(() => translation.readSettings(context.actorContext))
    },
  },
  {
    name: 'nessie_clients_translation_settings_update',
    title: 'Update team translation settings',
    effect: 'write',
    description: 'Set the selected team’s translation switch and model level as a team administrator. '
      + 'Get the current revision and available levels from nessie_clients_translation_settings_get first.',
    inputSchema: UpdateCommsTranslationSettingsSchema.innerType().shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const translation = context.clients?.translation
      if (!translation) return CLIENTS_UNAVAILABLE
      const parsed = UpdateCommsTranslationSettingsSchema.safeParse(input)
      if (!parsed.success) return validationRefusal(parsed.error)
      return clientsCall(() => translation.updateSettings(context.actorContext, parsed.data))
    },
  },
  {
    name: 'nessie_clients_language_preferences_get',
    title: 'Read your Clients language preferences',
    effect: 'read',
    description: 'Read this account’s saved Clients spoken languages, reading language and default translation mode.',
    inputSchema: {},
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      const user = await context.prisma.user.findUnique({
        where: { id: context.actorContext.actor.actorId },
        select: { preferences: true },
      })
      if (!user) return { code: 'NOT_FOUND', error: 'Account not found.' }
      return languagePreferences(user.preferences)
    },
  },
  {
    name: 'nessie_clients_language_preferences_update',
    title: 'Update your Clients language preferences',
    effect: 'write',
    description: 'Change this account’s Clients spoken languages, reading language or default translation mode. '
      + 'Pass the whole spoken-language list when changing it. Omit fields to keep them.',
    inputSchema: ClientsLanguagePreferencesSchema.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const patch = ClientsLanguagePreferencesSchema.parse(input)
      const user = await patchUserPreferences(context.prisma, context.actorContext.actor.actorId, patch)
      return languagePreferences(user.preferences)
    },
  },
  {
    name: 'nessie_clients_conversation_translation_set',
    title: 'Set translation for a conversation',
    effect: 'write',
    description: 'Set how this account reads one conversation: inherit its default, translate into a language, '
      + 'or show the original. Find the conversation with nessie_clients_conversation_get first.',
    inputSchema: SetConversationSchema.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const translation = context.clients?.translation
      if (!translation) return CLIENTS_UNAVAILABLE
      const { conversationId, ...body } = SetConversationSchema.parse(input)
      const parsed = UpdateCommsConversationTranslationStateSchema.safeParse(body)
      if (!parsed.success) return validationRefusal(parsed.error)
      return clientsCall(() => translation.setConversation(context.actorContext, conversationId, parsed.data))
    },
  },
  {
    name: 'nessie_clients_message_translate',
    title: 'Translate a Clients message',
    effect: 'write',
    description: 'Translate one message from nessie_clients_conversation_get. A new translation uses the '
      + 'selected team’s model credits and is cached for later reads.',
    inputSchema: TranslateMessageSchema.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const translation = context.clients?.translation
      if (!translation) return CLIENTS_UNAVAILABLE
      const { conversationId, messageId, ...body } = TranslateMessageSchema.parse(input)
      return clientsCall(() => translation.translateMessage(context.actorContext, conversationId, messageId, body))
    },
  },
  {
    name: 'nessie_clients_reply_translate',
    title: 'Translate a Clients reply draft',
    effect: 'write',
    description: 'Translate a Markdown reply draft for a conversation from nessie_clients_conversation_get using '
      + 'the team’s model credits. If sending the translation with nessie_clients_reply_send, pass the translated '
      + 'body and include the original body and both language tags in translationSource.',
    inputSchema: TranslateReplySchema.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const translation = context.clients?.translation
      if (!translation) return CLIENTS_UNAVAILABLE
      const { conversationId, ...body } = TranslateReplySchema.parse(input)
      return clientsCall(() => translation.translateReply(context.actorContext, conversationId, body))
    },
  },
  {
    name: 'nessie_clients_contact_language_policy_get',
    title: 'Read a contact’s language policy',
    effect: 'read',
    description: 'Read a contact’s declared languages, preferred reply language, handling rule and revision. '
      + 'Find the current contact with nessie_clients_contact_get first.',
    inputSchema: { contactId: ContactIdSchema },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      return clientsCall(() => readContactLanguagePolicy(
        context.prisma, context.actorContext, ContactIdSchema.parse(input.contactId),
      ))
    },
  },
  {
    name: 'nessie_clients_contact_language_policy_set',
    title: 'Set a contact’s language policy',
    effect: 'write',
    description: 'Replace a contact’s declared languages, preferred reply language and handling rule. '
      + 'Read the revision with nessie_clients_contact_language_policy_get first. Requires managing the contact’s channels.',
    inputSchema: SetContactPolicySchema.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const translation = context.clients?.translation
      if (!translation) return CLIENTS_UNAVAILABLE
      const { contactId, ...body } = SetContactPolicySchema.parse(input)
      const parsed = UpdateCommsContactLanguagePolicySchema.safeParse(body)
      if (!parsed.success) return validationRefusal(parsed.error)
      return clientsCall(() => translation.setContactPolicy(context.actorContext, contactId, parsed.data))
    },
  },
]
