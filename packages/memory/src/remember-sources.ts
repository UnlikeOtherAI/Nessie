import type { PrismaClient } from '@prisma/client'
import { requestHash, type Cohort, type MemoryBinding, type MemorySource } from '@remember-ninja/learning'
import { canUserReadDisclosureBasis, canUserReadRunDerivedRecord,
  type BasisScopeRow, type MessagePrivateConversationSource } from '@nessie/runtime'
import { RunIdSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { rememberActorIdentity } from './remember-identity.js'

export type RememberSourceContent = {
  source: MemorySource
  content: string
  basis: readonly BasisScopeRow[]
  channelId: string
  teamId: string
  publicChannel: boolean
  humanAuthorId: string | null
  /** Original private authors, including inherited run/checkpoint lineage. */
  disclosureSources: readonly MessagePrivateConversationSource[]
}
export type ExternalRememberSourceLoader = (input: {
  source: MemorySource; binding: MemoryBinding; actorContext: AuthorizedActionContext;
}) => Promise<RememberSourceContent | null>

const channelSelect = {
  id: true, teamId: true, visibility: true, organizationId: true,
  members: { select: { userId: true } },
} as const

/** Hash only extant canonical source state, never a truncated historical preview. */
export const rememberMessageRevision = (value: {
  id: string; content: string; editedAt: Date | null; deletedAt: Date | null;
}): string => requestHash({
  id: value.id, content: value.content, editedAt: value.editedAt?.toISOString() ?? null,
  deletedAt: value.deletedAt?.toISOString() ?? null,
})
export const rememberToolRevision = (value: {
  id: string; inputSummary: string; outputPreview: string | null; success: boolean | null; endedAt: Date | null;
}): string => requestHash({
  id: value.id, inputSummary: value.inputSummary, outputPreview: value.outputPreview,
  success: value.success, endedAt: value.endedAt?.toISOString() ?? null,
})
export const rememberEventRevision = (value: { id: string; eventType: string; payload: unknown }): string =>
  requestHash({ id: value.id, eventType: value.eventType, payload: value.payload })

export const loadRememberSource = async (
  prisma: PrismaClient,
  source: MemorySource,
  binding: MemoryBinding,
  actorContext: AuthorizedActionContext,
  external?: ExternalRememberSourceLoader,
): Promise<RememberSourceContent | null> => {
  const { actor, userId, identity } = rememberActorIdentity(actorContext)
  if (source.rootId !== source.id || source.epoch !== 0) return null
  if ((source.kind === 'message' || source.kind === 'tool_call' || source.kind === 'run_event')
    && !RunIdSchema.safeParse(source.id).success) return null
  if (source.kind === 'message') {
    const message = await prisma.message.findFirst({
      where: { id: source.id, deletedAt: null, thread: { channel: { organizationId: actor.tenant.organizationId } } },
      select: { id: true, content: true, editedAt: true, deletedAt: true, userId: true, role: true,
        basisScopes: { select: { scopeId: true, scopeType: true } },
        disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
        thread: { select: { channel: { select: channelSelect } } },
      },
    })
    if (!message || rememberMessageRevision(message) !== source.revision) return null
    const channel = message.thread.channel
    if (channel.visibility !== 'public' && !channel.members.some((member) => member.userId === userId)) return null
    if (!(await canUserReadDisclosureBasis(prisma, {
      organizationId: actor.tenant.organizationId, userId, uoaIdentity: identity,
      agentId: binding.agentId, channelId: channel.id, messageId: message.id,
      basis: message.basisScopes, disclosureSources: message.disclosureSources,
    }))) return null
    const disclosureSources = [...message.disclosureSources]
    if (channel.visibility !== 'public' && !disclosureSources.some((item) => item.sourceChannelId === channel.id)) {
      disclosureSources.push({ sourceChannelId: channel.id,
        sourceAuthorUserId: message.role === 'user' ? message.userId : null })
    }
    return { source, content: message.content, basis: message.basisScopes, channelId: channel.id,
      teamId: channel.teamId, publicChannel: channel.visibility === 'public',
      humanAuthorId: message.role === 'user' ? message.userId : null, disclosureSources }
  }
  if (source.kind === 'tool_call' || source.kind === 'run_event') {
    const tool = source.kind === 'tool_call' ? await prisma.toolCall.findUnique({
      where: { id: source.id }, select: { id: true, runId: true, inputSummary: true, outputPreview: true,
        success: true, endedAt: true, toolName: true },
    }) : null
    const event = source.kind === 'run_event' ? await prisma.taskEvent.findUnique({
      where: { id: source.id }, select: { id: true, eventType: true, payload: true,
        task: { select: { runId: true, organizationId: true } } },
    }) : null
    const runId = tool?.runId ?? event?.task.runId
    const revision = tool ? rememberToolRevision(tool) : event ? rememberEventRevision(event) : null
    if (!runId || revision !== source.revision) return null
    if (event && event.task.organizationId !== actor.tenant.organizationId) return null
    if (!(await canUserReadRunDerivedRecord(prisma, {
      organizationId: actor.tenant.organizationId, userId, uoaIdentity: identity, runId,
    }))) return null
    const run = await prisma.run.findFirst({
      where: { id: runId, thread: { channel: { organizationId: actor.tenant.organizationId } } },
      select: { basisScopes: { select: { scopeId: true, scopeType: true } },
        checkpoint: { select: { disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } } } },
        triggerMessage: { select: { userId: true, role: true,
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
          basisScopes: { select: { scopeId: true, scopeType: true } } } },
        thread: { select: { channel: { select: channelSelect } } } },
    })
    if (!run?.thread) return null
    const channel = run.thread.channel
    const basis = [...run.basisScopes, ...run.triggerMessage?.basisScopes ?? []]
    const disclosureSources = [...run.triggerMessage?.disclosureSources ?? [],
      ...run.checkpoint?.disclosureSources ?? []]
    if (channel.visibility !== 'public' && run.triggerMessage?.role === 'user') {
      disclosureSources.push({ sourceChannelId: channel.id, sourceAuthorUserId: run.triggerMessage.userId })
    }
    // Legacy channel restrictions without author provenance remain explicitly unknown.
    for (const scope of basis.filter((row) => row.scopeType === 'channel')) {
      if (!disclosureSources.some((item) => item.sourceChannelId === scope.scopeId)) {
        disclosureSources.push({ sourceChannelId: scope.scopeId, sourceAuthorUserId: null })
      }
    }
    if (channel.visibility !== 'public'
      && !disclosureSources.some((item) => item.sourceChannelId === channel.id)) {
      disclosureSources.push({ sourceChannelId: channel.id, sourceAuthorUserId: null })
    }
    return { source, content: tool ? JSON.stringify({ tool: tool.toolName, success: tool.success,
      inputSummary: tool.inputSummary, outputPreview: tool.outputPreview,
      limitation: 'Redacted lifecycle preview; exact arguments and task completion are not established.' })
      : JSON.stringify({ eventType: event!.eventType, payload: event!.payload }),
    basis, channelId: channel.id, disclosureSources,
    teamId: channel.teamId, publicChannel: channel.visibility === 'public', humanAuthorId: null }
  }
  return external ? external({ source, binding, actorContext }) : null
}

export const sourceFitsRememberAudience = (
  content: RememberSourceContent,
  input: { cohort: Cohort | null; localTeamId: string; localOrganizationId: string;
    localUserId: string; personalDestination: boolean },
): boolean => {
  if (content.teamId !== input.localTeamId) return false
  if (input.personalDestination && input.cohort?.scope !== 'shared') {
    // Being allowed to read derived content never transfers another person's private audience.
    if (content.disclosureSources.some(source => source.sourceAuthorUserId !== input.localUserId)) return false
    if (!content.publicChannel && (content.humanAuthorId !== null && content.humanAuthorId !== input.localUserId
      || !content.disclosureSources.some(source => source.sourceChannelId === content.channelId))) return false
    return content.basis.every(scope =>
      (scope.scopeType === 'organization' && scope.scopeId === input.localOrganizationId)
      || (scope.scopeType === 'team' && scope.scopeId === input.localTeamId)
      || (scope.scopeType === 'user' && scope.scopeId === input.localUserId)
      || (scope.scopeType === 'channel' && content.disclosureSources.some(source =>
        source.sourceChannelId === scope.scopeId && source.sourceAuthorUserId === input.localUserId)))
  }
  // Shared learning is derived only from evidence that the whole team may read.
  // An exact-content disclosure route can be added through the existing approval machinery.
  return content.disclosureSources.length === 0 && content.publicChannel
    && content.teamId === input.localTeamId && content.basis.every((scope) =>
    (scope.scopeType === 'organization' && scope.scopeId === input.localOrganizationId)
    || (scope.scopeType === 'team' && scope.scopeId === input.localTeamId))
}
