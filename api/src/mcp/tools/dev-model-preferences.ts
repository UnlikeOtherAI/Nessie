import { prepareActorHumanAuthority } from '@nessie/runtime'
import {
  DevModelPreferencesUpdateBodySchema,
} from '@nessie/schemas/dev-model-preferences'

import {
  DevModelPreferencesError,
  readDevModelPreferences,
  writeDevModelPreferences,
} from '../../services/dev-model-preferences.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const prepareActor = async (context: McpToolContext) => {
  if (context.actorContext.actor.actorType !== 'user' || !context.actorContext.tenant.teamId) {
    throw new Error('Dev model preferences require an admitted person in a selected team.')
  }
  if (!context.humanAuthority) return context.actorContext
  const prepared = await prepareActorHumanAuthority(context.prisma, context.humanAuthority, context.actorContext)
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
    description: 'Read the selected team’s Dev model & effort preference table, live discovered models from connected computers, and the compiled prompt table.',
    effect: 'read',
    requiredScope: 'coding_sessions_read',
    inputSchema: {},
    async run(context) {
      requireScope(context.scopes, 'coding_sessions_read')
      const actor = await prepareActor(context)
      return handlePreferencesCall(() => readDevModelPreferences(serviceDepsOf(context), actor))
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
      const actor = await prepareActor(context)
      const body = DevModelPreferencesUpdateBodySchema.parse(input)
      return handlePreferencesCall(() => writeDevModelPreferences(serviceDepsOf(context), actor, body))
    },
  },
]
