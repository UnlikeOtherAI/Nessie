import { isT3GroupAction, T3LocalThreadIdSchema, T3ThreadOrganizeSchema } from '@nessie/schemas'
import { t3OrganizeFailureText } from '@nessie/executor-manage'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import { z } from 'zod'
import { organizeT3ForPerson } from '../../services/dev-thread-organize.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

export const devThreadOrganizeTools = (): McpToolDefinition[] =>
  (['organize', 'group'] as const).map(kind => ({
    name: 'nessie_dev_thread_' + kind,
    title: kind === 'group' ? 'Group a T3 coding session' : 'Organize a T3 coding session',
    description: kind === 'group'
      ? 'Assign a group to a T3 coding session, create a named group, or clear its group.'
      : 'Pin, snooze, settle, archive, or restore an admitted T3 coding session on the selected team.',
    effect: 'write',
    requiredScope: 'coding_sessions_execute',
    inputSchema: { target: z.union([z.object({ sessionId: z.string().uuid() }).strict(),
      z.object({ executorId: z.string().uuid(), threadId: T3LocalThreadIdSchema }).strict()]),
      change: T3ThreadOrganizeSchema },
    run: async (context, input) => {
      requireScope(context.scopes, 'coding_sessions_execute')
      const change = T3ThreadOrganizeSchema.parse(input.change)
      if (isT3GroupAction(change.action) !== (kind === 'group')) return { error: 'INVALID_T3_ACTION' }
      if (!context.taskVisibilityFor || !context.personDisplays) return { error: 'T3_SESSION_UNAVAILABLE' }
      const target = z.union([z.object({ sessionId: z.string().uuid() }).strict(),
        z.object({ executorId: z.string().uuid(), threadId: T3LocalThreadIdSchema }).strict()]).parse(input.target)
      const prepared = context.humanAuthority
        ? await prepareActorHumanAuthority(context.humanAuthority, context.actorContext, { fresh: true })
        : undefined
      if (prepared && !prepared.actorContext || !prepared && context.actorContext.actionContext.uoaIdentity)
        return { ok: false, code: 'gone' }
      const result = await organizeT3ForPerson({ prisma: context.prisma, encryptionKeyRing: context.encryptionKeyRing,
        taskVisibilityFor: context.taskVisibilityFor, personDisplays: context.personDisplays,
      }, prepared?.actorContext ?? context.actorContext, target, change)
      return result.ok ? { ...result, ...(kind === 'group' ? { group: result.row.group ?? null } : {}) }
        : { ...result, message: t3OrganizeFailureText(result) }
    },
  }))
