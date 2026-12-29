import { previewDevModels } from '../../services/dev-model-preview.js'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import {
  DevModelPreferencesPreviewBodySchema, DevModelPreferencesUpdateBodySchema,
} from '@nessie/schemas/dev-model-preferences'

import {
  DevModelPreferencesError,
  readDevModelPreferences,
  writeDevModelPreferences,
} from '../../services/dev-model-preferences.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const prepareActor = async (context: McpToolContext, fresh: boolean) => {
  if (context.actorContext.actor.actorType !== 'user' || !context.actorContext.tenant.teamId) {
    throw new DevModelPreferencesError(
      'TEAM_REQUIRED',
      400,
      'Dev model preferences require an admitted person in a selected team.',
    )
  }
  if (!context.humanAuthority) return context.actorContext
  const prepared = await prepareActorHumanAuthority(context.humanAuthority, context.actorContext, { fresh })
  if (prepared.decision.status === 'unavailable') {
    throw new Error('Your team access could not be verified. Please retry.')
  }
  if (!prepared.actorContext) {
    throw new DevModelPreferencesError('FORBIDDEN', 403, 'You do not have access to this team.')
  }
  return prepared.actorContext
}

const serviceDepsOf = (context: McpToolContext) => {
  if (!context.uoaAssuranceResolver) {
    throw new Error('Dev model preferences require organisation assurance resolution.')
  }
  return {
    prisma: context.prisma,
    encryptionKeyRing: context.encryptionKeyRing,
    uoaAssuranceResolver: context.uoaAssuranceResolver,
  }
}

const handlePreferencesCall = async <T>(fn: () => Promise<T>) => {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof DevModelPreferencesError) {
      return {
        isError: true as const,
        error: {
          code: error.code,
          message: error.message,
          ...(error.current ? { current: error.current } : {}),
        },
      }
    }
    throw error
  }
}

export const devModelPreferencesTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_dev_model_preferences_get',
    title: 'Read Dev model preferences',
    description: 'Read team model and effort preferences, available models and prompt, or preview unsaved rows.',
    effect: 'read',
    requiredScope: 'coding_sessions_read',
    inputSchema: { preview: DevModelPreferencesPreviewBodySchema.optional() },
    async run(context, input) {
      requireScope(context.scopes, 'coding_sessions_read')
      return handlePreferencesCall(async () => {
        const actor = await prepareActor(context, false)
        const view = await readDevModelPreferences(serviceDepsOf(context), actor, { persistCatalog: false })
        return input.preview ? previewDevModels(view, DevModelPreferencesPreviewBodySchema.parse(input.preview)) : view
      })
    },
  },
  {
    name: 'nessie_dev_model_preferences_set',
    title: 'Update Dev model preferences',
    description: 'Update the selected team’s Dev model & effort preference rows, dismiss an upgrade notice, or reset to Nessie defaults. Requires team management permission.',
    effect: 'write',
    requiredScope: 'coding_sessions_execute',
    inputSchema: DevModelPreferencesUpdateBodySchema.shape,
    async run(context, input) {
      requireScope(context.scopes, 'coding_sessions_execute')
      const body = DevModelPreferencesUpdateBodySchema.parse(input)
      return handlePreferencesCall(async () => {
        const actor = await prepareActor(context, true)
        return writeDevModelPreferences(serviceDepsOf(context), actor, body)
      })
    },
  },
]
