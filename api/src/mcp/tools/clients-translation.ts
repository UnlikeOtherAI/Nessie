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
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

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

export const runContactLanguagePolicyGet = async (context: McpToolContext, input: Record<string, unknown>) => {
  requireScope(context.scopes, 'clients_read')
  return clientsCall(() => readContactLanguagePolicy(
    context.prisma, context.actorContext, ContactIdSchema.parse(input.contactId),
  ))
}

export const runContactLanguagePolicySet = async (context: McpToolContext, input: Record<string, unknown>) => {
  requireScope(context.scopes, 'clients_write')
  const translation = context.clients?.translation
  if (!translation) return CLIENTS_UNAVAILABLE
  const { contactId, ...body } = SetContactPolicySchema.parse(input)
  const parsed = UpdateCommsContactLanguagePolicySchema.safeParse(body)
  if (!parsed.success) return validationRefusal(parsed.error)
  return clientsCall(() => translation.setContactPolicy(context.actorContext, contactId, parsed.data))
}

const TranslationReadScope = z.enum(['team', 'user', 'contact'])
const TranslationWriteScope = z.enum(['team', 'user', 'conversation', 'contact'])
const TranslateKind = z.enum(['message', 'reply'])

export const clientsTranslationTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_translation_get',
    title: 'Read translation settings, preferences or contact policy',
    effect: 'read',
    description: 'Read translation config: `scope: "team"` reads team switch/model level/revision; '
      + '`scope: "user"` reads your spoken/reading languages and default mode; '
      + '`scope: "contact"` (with `contactId`) reads a contact’s language policy and revision.',
    inputSchema: {
      scope: TranslationReadScope,
      contactId: ContactIdSchema.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const scope = TranslationReadScope.parse(input.scope)
      if (scope === 'team') {
        const translation = context.clients?.translation
        if (!translation) return CLIENTS_UNAVAILABLE
        return clientsCall(() => translation.readSettings(context.actorContext))
      }
      if (scope === 'user') {
        const user = await context.prisma.user.findUnique({
          where: { id: context.actorContext.actor.actorId },
          select: { preferences: true },
        })
        if (!user) return { code: 'NOT_FOUND', error: 'Account not found.' }
        return languagePreferences(user.preferences)
      }
      return runContactLanguagePolicyGet(context, input)
    },
  },
  {
    name: 'nessie_clients_translation_set',
    title: 'Update translation settings, preferences or policy',
    effect: 'write',
    description: 'Update translation settings (`scope`: team, user, conversation or contact). '
      + 'team takes team translation switch/model level/revision; user takes spoken/reading language preferences; '
      + 'conversation takes `conversationId` + mode/language; contact takes `contactId` + languages/preferredLanguage/handling/revision.',
    inputSchema: {
      scope: TranslationWriteScope,
      conversationId: ConversationIdSchema.optional(),
      contactId: ContactIdSchema.optional(),
      ...Object.fromEntries(Object.entries(UpdateCommsTranslationSettingsSchema.innerType().shape).map(([k, v]) => [k, v.optional()])),
      ...ClientsLanguagePreferencesSchema.shape,
      ...Object.fromEntries(Object.entries(UpdateCommsConversationTranslationStateSchema.innerType().shape).map(([k, v]) => [k, v.optional()])),
      ...Object.fromEntries(Object.entries(UpdateCommsContactLanguagePolicySchema.innerType().shape).map(([k, v]) => [k, v.optional()])),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const { scope: rawScope, ...rest } = input
      const scope = TranslationWriteScope.parse(rawScope)
      if (scope === 'team') {
        const translation = context.clients?.translation
        if (!translation) return CLIENTS_UNAVAILABLE
        const parsed = UpdateCommsTranslationSettingsSchema.safeParse(rest)
        if (!parsed.success) return validationRefusal(parsed.error)
        return clientsCall(() => translation.updateSettings(context.actorContext, parsed.data))
      }
      if (scope === 'user') {
        const patch = ClientsLanguagePreferencesSchema.parse(rest)
        const user = await patchUserPreferences(context.prisma, context.actorContext.actor.actorId, patch)
        return languagePreferences(user.preferences)
      }
      if (scope === 'conversation') {
        const translation = context.clients?.translation
        if (!translation) return CLIENTS_UNAVAILABLE
        const { conversationId, ...body } = SetConversationSchema.parse(rest)
        const parsed = UpdateCommsConversationTranslationStateSchema.safeParse(body)
        if (!parsed.success) return validationRefusal(parsed.error)
        return clientsCall(() => translation.setConversation(context.actorContext, conversationId, parsed.data))
      }
      return runContactLanguagePolicySet(context, rest)
    },
  },
  {
    name: 'nessie_clients_translate',
    title: 'Translate a Clients message or reply draft',
    effect: 'write',
    description: 'Translate a conversation message (`kind: "message"` with `conversationId`, `messageId`, `targetLanguage`) '
      + 'or a Markdown reply draft (`kind: "reply"` with `conversationId`, `body`, `targetLanguage`, optional `sourceLanguage`). '
      + 'Uses the team’s model credits.',
    inputSchema: {
      kind: TranslateKind,
      conversationId: ConversationIdSchema,
      messageId: z.string().uuid().optional().describe('For kind message: message id from nessie_clients_conversation_get.'),
      ...Object.fromEntries(Object.entries(TranslateCommsMessageInputSchema.shape).map(([k, v]) => [k, v.optional()])),
      ...Object.fromEntries(Object.entries(TranslateCommsReplyInputSchema.shape).map(([k, v]) => [k, v.optional()])),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const translation = context.clients?.translation
      if (!translation) return CLIENTS_UNAVAILABLE
      const { kind: rawKind, ...rest } = input
      const kind = TranslateKind.parse(rawKind)
      if (kind === 'message') {
        const { conversationId, messageId, ...body } = TranslateMessageSchema.parse(rest)
        return clientsCall(() => translation.translateMessage(context.actorContext, conversationId, messageId, body))
      }
      const { conversationId, ...body } = TranslateReplySchema.parse(rest)
      return clientsCall(() => translation.translateReply(context.actorContext, conversationId, body))
    },
  },
]
