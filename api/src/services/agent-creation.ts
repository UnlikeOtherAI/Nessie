import { attributionFromActorContext } from '@nessie/runtime'
import { isAdminActor, type AgentModelTier, type AuthorizedActionContext, type StoredAgentThinking } from '@nessie/schemas'
import {
  assertAgentModelSelection,
  generateAvatarForNewAgent,
  ledgerAgentModelCatalogRequestHeaders,
  resolveAgentAvatarStyleSafely,
} from '@nessie/team-admin'
import type { z } from 'zod'

import type { CreateAgentBodySchema } from '../contracts/agents.js'
import { captureApiFault } from '../lib/api-faults.js'
import type { KnowledgeAccess } from './knowledge-reader.js'
import type { RouteDeps } from '../routes/types.js'
import { migrateLegacyAgentCoreDocuments } from './agent-core-documents.js'
import { createAgentRecord, validateAgentCreateInput } from './agents.js'
import { emitAuditEvent } from './audit.js'
import { createExecutorAgentRecord } from './executor-agent-create.js'

/*
 * Creating an agent for the person asking: the one function behind
 * `POST /api/v1/agents` and the MCP `nessie_agent_create` tool, so a program
 * signed in as a person makes exactly the agent that person's form would
 * (docs/standards/paired-agents.md). Refusals are thrown as the typed errors
 * the validators raise; each caller maps them to its own answer.
 */

export type AgentCreationDeps = Pick<RouteDeps,
  'config' | 'fileService' | 'humanAuthority' | 'ledgerIdentity' | 'prisma' | 'subscriptionSecrets'>

export type CreateAgentBody = z.infer<typeof CreateAgentBodySchema>

export const createAgentForPerson = async (
  deps: AgentCreationDeps,
  coreKnowledge: Pick<KnowledgeAccess, 'buildViewer' | 'provider'>,
  actorContext: AuthorizedActionContext,
  body: CreateAgentBody,
  onAvatarFailure?: (error: unknown) => void,
  onCoreDocumentsFailure?: (error: unknown, agentId: string) => void,
) => {
  const { prisma } = deps
  // Validate before a missing avatar triggers billed prompt/image calls.
  await validateAgentCreateInput(prisma, {
    sourceActor: actorContext, teamId: actorContext.tenant.teamId,
    organizationId: actorContext.tenant.organizationId,
    ownerUserId: actorContext.actor.actorId,
    toolPolicy: body.toolPolicy,
    visibility: body.visibility,
  })
  let modelSubscriptionId: string | null = null
  let modelTier: AgentModelTier | undefined
  let thinking: StoredAgentThinking | undefined
  if (!body.executorModelSelection && (body.model !== undefined || body.provider !== undefined
    || body.modelSubscriptionId !== undefined || body.modelTier !== undefined || body.thinking !== undefined)) {
    const selection = await assertAgentModelSelection(prisma, {
      subscriptionSecrets: deps.subscriptionSecrets,
      actingUserId: actorContext.actor.actorId,
      actingUserIsOrganizationAdmin: isAdminActor(actorContext),
      sourceActor: actorContext,
      config: deps.config.model,
      ...(process.env.LEDGER_PUBLIC_URL
        ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
        : {}),
      model: body.model,
      modelSubscriptionId: body.modelSubscriptionId,
      modelTier: body.modelTier,
      organizationId: actorContext.tenant.organizationId,
      ownerUserId: actorContext.actor.actorId,
      thinking: body.thinking,
      provider: body.provider,
      requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
        actorContext,
        ledgerIdentity: deps.ledgerIdentity,
      }),
      teamId: actorContext.tenant.teamId,
    })
    modelSubscriptionId = selection.modelSubscriptionId
    modelTier = selection.modelTier ?? undefined
    thinking = selection.thinking ?? undefined
  }
  // The one shared generate-then-attach seam, so a chat-created agent gets
  // the same face this gives. A failed picture never fails the creation — the
  // agent works without one, and the person can generate one from the detail
  // page.
  const generatedAvatar = body.executorModelSelection ? null : await generateAvatarForNewAgent({
    actorContext,
    agent: {
      name: body.name,
      role: body.role ?? 'assistant',
      systemPrompt: body.systemPrompt,
    },
    config: deps.config.model,
    existingAvatarAttachmentId: body.avatarAttachmentId,
    fileService: deps.fileService,
    ledgerIdentity: deps.ledgerIdentity,
    ...(onAvatarFailure ? { onFailure: onAvatarFailure } : {}),
    // The team's style, the same one the Agent Designer draws in.
    style: await resolveAgentAvatarStyleSafely(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId ?? null,
    }),
  })
  const createInput = {
    sourceActor: actorContext,
    modelSubscriptionId,
    avatarAttachmentId: body.avatarAttachmentId ?? generatedAvatar?.avatarAttachmentId,
    avatarBackgroundColor: generatedAvatar?.avatarBackgroundColor,
    ...(!body.avatarAttachmentId && generatedAvatar
      ? { avatarOrigin: 'generated' as const, avatarStyle: generatedAvatar.avatarStyle }
      : {}),
    effort: body.effort, contextStrategy: body.contextStrategy,
    defaultRunCreditCap: body.defaultRunCreditCap,
    model: body.model,
    ...(modelTier ? { modelTier } : {}),
    ...(thinking ? { thinking } : {}),
    name: body.name,
    organizationId: actorContext.tenant.organizationId,
    // The person asking is this agent's steward, so a member keeps sight of
    // it before it is bound to any channel.
    ownerUserId: actorContext.actor.actorId,
    projectId: actorContext.tenant.projectId,
    provider: body.provider,
    role: body.role ?? 'assistant',
    systemPrompt: body.systemPrompt,
    teamId: actorContext.tenant.teamId,
    todosEnabled: body.todosEnabled,
    voiceName: body.voiceName,
    speakingStyle: body.speakingStyle,
    toolPolicy: body.toolPolicy,
    visibility: body.visibility,
  }
  const agent = body.executorModelSelection
    ? await createExecutorAgentRecord(prisma, createInput, {
      organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId,
      userId: actorContext.actor.actorId, uoaIdentity: actorContext.actionContext.uoaIdentity,
    }, body.executorModelSelection, deps.config, { humanAuthority: deps.humanAuthority })
    : await createAgentRecord(prisma, createInput)

  // New agents cross the same boundary immediately. Their creation fields
  // seed the first Markdown versions; no later Designer save is allowed to
  // revive a second writable prompt column. Provisioning is idempotent and
  // self-repairing on the next read, Finder load, or run admission, so a
  // post-commit failure here must not turn an already-committed agent into a
  // 500 (which prompts the caller to retry and create duplicate agents).
  try {
    await coreKnowledge.buildViewer(actorContext)
    await migrateLegacyAgentCoreDocuments(
      prisma,
      coreKnowledge.provider,
      deps.fileService,
      {
        agentId: agent.id,
        attribution: attributionFromActorContext(actorContext),
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      },
    )
  } catch (error) {
    captureApiFault(error, 'agent_creation', 'agent_core_documents_provision_failed')
    if (onCoreDocumentsFailure) {
      onCoreDocumentsFailure(error, agent.id)
    } else {
      console.warn(
        '[agent-creation] agent core document provisioning failed after commit; next read or run will repair',
        { agentId: agent.id, error },
      )
    }
  }

  // Provenance: a column transfer overwrites the current steward, so who
  // originally created an agent survives only in the tamper-evident chain.
  // Nothing emitted this before, which is exactly why no honest ownership
  // backfill was possible for existing rows.
  await emitAuditEvent(prisma, {
    actorContext,
    action: 'agent.created',
    metadata: { ownerUserId: actorContext.actor.actorId },
    outcome: 'success',
    resourceId: agent.id,
    resourceType: 'agent',
  })
  return agent
}
