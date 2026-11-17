import { personalInferenceAuthorityIsUnavailable, PersonalInferenceAuthorityUnavailableError }
  from './personal-inference-authority-error.js'
import { prepareLocalInferenceBindingActivation, lockLocalInferenceSelectionAuthority } from './personal-inference-binding-authority.js'
import type { PersonalInferenceAuthorityDeps } from './executor-personal-principal.js'
import type { NessieConfig } from '@nessie/config'
import type { AgentContextStrategy } from '@nessie/schemas'

import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, conversableSiteAgentFilter, selectedTeamIdOf } from '@nessie/db'
import { suspendStandingPoliciesForAgentChangeInTransaction } from '@nessie/executor-manage'
import type {
  AgentAvatarBackgroundColor,
  AgentEffort,
  AgentModelTier,
  StoredAgentThinking,
  AgentRecord,
  AgentRunLimits,
} from '@nessie/schemas'

import {
  acquireAgentTodoAgentLock,
} from './agent-todo-lock.js'
import {
  AGENT_MANAGEMENT_ERROR_CODES,
  AgentManagementError,
  assertAgentOwnerIsActiveMember,
  runLimitsWriteValue,
  speakingStyleWriteValue,
  rejectAgentNameConflict,
} from './agent-create.js'
import {
  AGENT_EDIT_AUTHORITY_ERROR_CODES,
  AgentEditAuthorityError,
  assertAgentEditAuthority,
  assertAgentFieldAuthority,
  type AgentEditActor,
} from './agent-edit-authority.js'
import { resolveAgentActorEntitlements, prepareDerivedActorHumanAuthority } from '@nessie/runtime'
import { prepareTeamMembershipSnapshot } from './team-membership-snapshot.js'
import {
  acquireAgentToolPolicyLock,
  mergeGenericAgentToolPolicy,
} from './agent-tool-policy-core.js'
import { agentOwnerPrincipalSelect, mapAgentRecord } from './agent-record.js'
import { activateLocalInferenceBinding } from './local-inference-binding-activation.js'
import { assertSingleModelChoice, planAgentModelWrite } from './agent-model-write.js'
export { activateLocalInferenceBinding }

/**
 * Rewriting an agent, under the acting person's live authority.
 *
 * Shared rather than an API service because the Agent Designer's `agent_update`
 * and `agent_avatar_update` tools do exactly what a person does by clicking, and
 * `api/src/services/*` is unreachable from the worker — a second copy would fork
 * the field-sensitive refusals and the system-managed gate on day one.
 *
 * The actor is threaded in rather than checked only at the route because the
 * body carries fields with *different* authorities — `ownerUserId` and
 * `todosEnabled` are narrower than the rest — and an actor-less service cannot
 * express that.
 */

const PERSONAL_ASSISTANT_AGENT_KIND = 'personal_assistant' as const
const PERSONAL_ASSISTANT_SURFACE_POLICY = 'dm_only' as const
const PERSONAL_ASSISTANT_DELEGATION_MODE = 'act_as_requesting_user' as const

export type UpdateAgentRecordInput = {
  agentKind?: 'personal_assistant' | 'shared'
  contextStrategy?: AgentContextStrategy
  effort?: AgentEffort
  defaultRunCreditCap?: string | null
  /** A person's own model only; an organisation-paid pair is refused. */
  model?: string
  /** Puts the agent on this tier of the organisation's models, clearing any named model. */
  modelTier?: AgentModelTier
  /** Thinking on the tier; `undefined` leaves it, null is Standard. Validated by `assertAgentModelSelection`. */
  thinking?: StoredAgentThinking
  /**
   * `undefined` leaves the pointer alone; `null` clears it. The validator
   * always returns an explicit value when the model/provider pair is being
   * written, so a Ledger selection actively clears a stale subscription.
   */
  modelSubscriptionId?: string | null
  /** Set only by the Designer's Save of an exact local binding its saver prepared. */
  localInferenceBindingId?: string | null
  name?: string
  /** undefined = leave stewardship alone; null = return to the unowned pool. */
  ownerUserId?: string | null
  provider?: string
  role?: string
  runLimits?: AgentRunLimits | null
  todosEnabled?: boolean
  /**
   * One of `GEMINI_LIVE_VOICES`. `undefined` leaves the stored voice alone;
   * `null` returns the agent to the deployment default.
   */
  voiceName?: string | null
  /**
   * How the agent talks to people — prompt text, never a preset id.
   * `undefined` leaves it alone; `null` or blank removes it.
   */
  speakingStyle?: string | null
  surfacePolicy?: 'dm_only' | 'shared'
  systemPrompt?: string
  systemManaged?: boolean
  delegationMode?: 'act_as_requesting_user' | 'none'
  organizationId: string
  toolPolicy?: Record<string, boolean>
}

export const updateAgentRecord = async (
  prisma: PrismaClient,
  agentId: string,
  actor: AgentEditActor,
  input: UpdateAgentRecordInput,
  personalInferenceConfig?: NessieConfig,
  personalAuthority: PersonalInferenceAuthorityDeps = {},
): Promise<AgentRecord | null> => {
  if (actor.sourceActor) {
    const prepared = await prepareDerivedActorHumanAuthority(actor.sourceActor, actor.sourceActor)
    if (prepared.decision.status !== 'allowed' || !prepared.actorContext) {
      throw new AgentEditAuthorityError(AGENT_EDIT_AUTHORITY_ERROR_CODES.MEMBERSHIP_INACTIVE,
        'The original authority for this change is unavailable.')
    }
    actor = { ...actor, sourceActor: prepared.actorContext }
  }
  assertSingleModelChoice(input)
  const entitlements = await resolveAgentActorEntitlements(prisma, actor)
  const ownerMembershipSnapshot = entitlements.kind === 'uoa' && input.ownerUserId
    && input.ownerUserId !== actor.userId && actor.sourceActor
    ? await prepareTeamMembershipSnapshot(prisma, actor.sourceActor, actor.assuranceResolver) : undefined
  const bindingAgent = input.localInferenceBindingId ? await prisma.agent.findFirst({ where: { id: agentId,
    organizationId: input.organizationId }, select: { teamId: true } }) : null
  const bindingAuthority = input.localInferenceBindingId ? await prepareLocalInferenceBindingActivation(prisma, {
    bindingId: input.localInferenceBindingId, organizationId: input.organizationId, editorUserId: actor.userId,
    teamId: bindingAgent?.teamId, config: personalInferenceConfig }, personalAuthority).catch(error => {
      if (personalInferenceAuthorityIsUnavailable(error)) throw new PersonalInferenceAuthorityUnavailableError()
      throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
        'The local computer, model, or policy changed before this form was saved.')
    }) : undefined
  return prisma.$transaction(async (tx) => {
    if (bindingAuthority) await lockLocalInferenceSelectionAuthority(tx, bindingAuthority)
    await acquireAgentToolPolicyLock(tx, agentId)
    const existing = await tx.agent.findFirst({
      where: {
        id: agentId,
        organizationId: input.organizationId,
        // Website-only installations are managed in site setup. Opted-in agents
        // use the same private instructions and settings as ordinary agents.
        siteAgentInstallation: conversableSiteAgentFilter(),
      },
    })
    if (!existing) return null

    // A blueprint-managed agent is refused HERE, not merely hidden by the
    // routes. Until now the only protection was route invisibility, while this
    // service happily rewrote a system row's prompt, policy and model if
    // anything ever reached it — and the Agent Designer plan deliberately widens
    // the read paths that kept it unreachable.
    if (existing.systemManaged) {
      throw new AgentEditAuthorityError(
        AGENT_EDIT_AUTHORITY_ERROR_CODES.SYSTEM_IMMUTABLE,
        'This agent is managed by Nessie itself and cannot be edited.',
      )
    }

    // After cutover these columns are inert migration inputs. Every supported
    // caller first commits FileService-backed canonical Markdown through
    // `writeCanonicalAgentCore`, then calls this record writer with the core
    // fields removed. Keeping this refusal here prevents a new caller from
    // silently creating a second active prompt representation.
    if (input.systemPrompt !== undefined || input.speakingStyle !== undefined) {
      const migrated = await tx.agentCoreDocumentMigration.findUnique({
        where: { agentId }, select: { id: true },
      })
      if (migrated) {
        throw new AgentEditAuthorityError(
          AGENT_EDIT_AUTHORITY_ERROR_CODES.CORE_CANONICAL_WRITE_REQUIRED,
          'Agent core instructions must be updated through their canonical document versions.',
        )
      }
    }

    // Edit authority plus the two narrower field gates, over the row actually
    // being written and the entitlement resolved before this transaction — never
    // the session claim or a network read while this lock is held.
    await assertAgentFieldAuthority(tx, actor, existing, {
      ...(input.ownerUserId === undefined ? {} : { ownerUserId: input.ownerUserId }),
      ...(input.todosEnabled === undefined ? {} : { todosEnabled: input.todosEnabled }),
    }, entitlements)

    // A transfer is any change of steward to a different person (or to the
    // unowned pool) on an agent currently running on a personal subscription.
    const changesOwner =
      input.ownerUserId !== undefined
      && input.ownerUserId !== existing.ownerUserId
    const transfersOwnership =
      existing.modelSubscriptionId !== null
      && changesOwner
    // A local binding is always personal to its original owner/custodian. Keep
    // the explicit local pin so the transferred agent fails closed instead of
    // silently moving prompt bytes to Ledger, but fence every outstanding
    // binding before the new owner is written.
    const transfersLocalInferenceOwnership =
      existing.localInferenceBindingId !== null
      && changesOwner

    if (existing.todosEnabled && input.todosEnabled === false) {
      await acquireAgentTodoAgentLock(tx, agentId)
      const enabledTriggers = await tx.agentTrigger.findMany({
        select: { config: true },
        where: { agentId, enabled: true },
      })
      if (enabledTriggers.some((trigger) => {
        const config = trigger.config
        return typeof config === 'object'
          && config !== null
          && !Array.isArray(config)
          && typeof config['todoTemplateId'] === 'string'
      })) {
        throw new AgentManagementError(
          AGENT_MANAGEMENT_ERROR_CODES.TODOS_IN_USE,
          'Pause enabled schedules that use to-do templates before disabling to-dos.',
        )
      }
    }

    // A private agent's immutable owner is encoded in its owner-only home DM.
    // Re-homing that surface is a disclosure-changing operation, so v1 makes
    // the caller publish first instead of leaving a broken or orphaned home.
    if (input.ownerUserId !== undefined && existing.visibility === 'private') {
      throw new AgentManagementError(
        AGENT_MANAGEMENT_ERROR_CODES.PRIVATE_TRANSFER_UNSUPPORTED,
        'Private agents cannot be transferred. Publish the agent before transferring it.',
      )
    }

    if (
      input.agentKind === PERSONAL_ASSISTANT_AGENT_KIND
      || input.systemManaged === true
      || input.surfacePolicy === PERSONAL_ASSISTANT_SURFACE_POLICY
      || input.delegationMode === PERSONAL_ASSISTANT_DELEGATION_MODE
    ) {
      throw new Error('PERSONAL_ASSISTANT_UPDATE_REQUIRES_BOOTSTRAP')
    }

    const toolPolicy = input.toolPolicy === undefined
      ? existing.toolPolicy
      : await mergeGenericAgentToolPolicy(
          tx,
          existing.toolPolicy,
          input.toolPolicy,
        )

    let localBinding: { id: string; modelName: string; provider: 'local/ollama' | 'executor/chatgpt' } | null = null
    if (transfersLocalInferenceOwnership && input.localInferenceBindingId !== undefined) {
      throw new AgentManagementError(
        AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
        'Transfer this agent separately from choosing a local model. The new owner chooses one on their own computer.',
      )
    }
    if (input.localInferenceBindingId !== undefined) {
      if (input.localInferenceBindingId === null) {
        throw new AgentManagementError(
          AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_REPLACEMENT_REQUIRED,
          'Choose another model before removing a local model selection.',
        )
      }
      localBinding = await activateLocalInferenceBinding(tx, {
        actor, authority: bindingAuthority,
        agent: existing,
        bindingId: input.localInferenceBindingId,
        organizationId: input.organizationId,
        scopeUserId: '', teamId: existing.teamId, config: personalInferenceConfig,
      })
    }

    if (transfersLocalInferenceOwnership) {
      await tx.agentLocalInferenceBinding.updateMany({
        data: { reason: 'ownership_changed', status: 'needs_rebinding' },
        where: {
          agentId,
          organizationId: input.organizationId,
          status: { in: ['active', 'pending'] },
        },
      })
    }

    // A system-managed agent has no steward by construction (the CHECK would
    // refuse), and a transfer target must be an active member of THIS agent's
    // organization — refused in words here rather than as a raw constraint
    // violation.
    if (input.ownerUserId !== undefined && !existing.systemManaged) {
      await assertAgentOwnerIsActiveMember(
        tx,
        input.organizationId,
        input.ownerUserId ?? undefined,
        { sourceActor: actor.sourceActor, teamId: actor.teamId ?? actor.sourceActor?.tenant.teamId,
          ownerMembershipSnapshot },
      )
    }
    // `undefined` carries the stored style forward; `null` (an emptied field)
    // clears it.
    const speakingStyle = speakingStyleWriteValue(input.speakingStyle)
    const modelWrite = planAgentModelWrite({
      existing, localBinding, transfersOwnership,
      patch: {
        ...(input.model === undefined ? {} : { model: input.model }),
        ...(input.modelSubscriptionId === undefined ? {} : { modelSubscriptionId: input.modelSubscriptionId }),
        ...(input.modelTier === undefined ? {} : { modelTier: input.modelTier }),
        ...(input.provider === undefined ? {} : { provider: input.provider }),
      },
    })
    const { fundingChanged, next: nextModel } = modelWrite
    // Leaving a model on somebody's computer ends its bindings with it.
    if (modelWrite.endsLocalBinding && !transfersLocalInferenceOwnership) {
      await tx.agentLocalInferenceBinding.updateMany({
        data: { reason: 'replaced', status: 'revoked' },
        where: { agentId, organizationId: input.organizationId, scopeUserId: '', status: { in: ['active', 'pending'] } },
      })
    }
    const fundingVersion = randomUUID()
    const agent = await tx.agent.update({
      where: { id: agentId },
      data: {
        ...(fundingChanged ? { modelFundingVersion: fundingVersion, modelSubscriptionGrants: {
          deleteMany: {},
          ...(nextModel.modelSubscriptionId ? { create: {
            organizationId: input.organizationId, supplierUserId: actor.userId,
            subscriptionId: nextModel.modelSubscriptionId, provider: nextModel.provider!,
            model: nextModel.model!, version: fundingVersion,
          } } : {}),
        } } : {}),
        agentKind: existing.agentKind,
        delegationMode: existing.delegationMode,
        effort: input.effort ?? existing.effort,
        // An owner transfer takes the agent off the previous owner's personal
        // plan (`planAgentModelWrite`): the new owner never inherits spend on
        // somebody else's subscription.
        model: nextModel.model,
        modelSubscriptionId: nextModel.modelSubscriptionId,
        modelTier: nextModel.modelTier,
        ...(input.thinking === undefined ? {} : { thinking: input.thinking }),
        localInferenceBindingId: nextModel.localInferenceBindingId,
        name: existing.systemManaged
          ? existing.name
          : input.name ?? existing.name,
        ownerUserId: existing.systemManaged
          ? existing.ownerUserId
          : input.ownerUserId === undefined
            ? existing.ownerUserId
            : input.ownerUserId,
        provider: nextModel.provider,
        role: input.role ?? existing.role,
        contextStrategy: existing.systemManaged ? 'standard' : input.contextStrategy ?? existing.contextStrategy,
        runLimits: runLimitsWriteValue(input.runLimits),
        defaultRunCreditCap: input.defaultRunCreditCap === undefined
          ? existing.defaultRunCreditCap : input.defaultRunCreditCap === null
            ? null : new Prisma.Decimal(input.defaultRunCreditCap),
        surfacePolicy: existing.surfacePolicy,
        systemPrompt: input.systemPrompt ?? existing.systemPrompt,
        systemManaged: existing.systemManaged,
        todosEnabled: existing.systemManaged
          ? existing.todosEnabled
          : input.todosEnabled ?? existing.todosEnabled,
        voiceName: input.voiceName === undefined ? existing.voiceName : input.voiceName,
        speakingStyle: speakingStyle === undefined ? existing.speakingStyle : speakingStyle,
        toolPolicy: toolPolicy ?? undefined,
      },
      include: {
        ownerPrincipal: agentOwnerPrincipalSelect(actor.organizationId),
        bindings: {
          orderBy: { createdAt: 'asc' },
          select: { channelId: true },
        },
        messages: {
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
          take: 1,
        },
        runs: {
          include: {
            toolCalls: {
              orderBy: { startedAt: 'desc' },
              select: {
                endedAt: true,
                startedAt: true,
                toolName: true,
              },
              take: 1,
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    })
    if (agent.name !== existing.name) {
      // The existing space trigger publishes the same id-only directory hint
      // as any folder rename, repairing mounted Finder/Latest/Recent readers.
      await tx.knowledgeSpace.updateMany({
        where: { ownerAgentId: agentId, organizationId: input.organizationId, deletedAt: null },
        data: { name: `${agent.name} — Documents` },
      })
    }
    // The agent's definition is part of what a standing policy's author
    // agreed to: an edit of it pauses their machine access, whoever saved it.
    await suspendStandingPoliciesForAgentChangeInTransaction(tx, { actor: { userId: actor.userId }, agentId })

    return mapAgentRecord(agent)
  }).catch(rejectAgentNameConflict)
}

/**
 * An agent's portrait follows the same edit authority as the rest of its
 * configuration — the live owner of a private or person-owned agent, anyone
 * entitled to a team-owned one, plus organization owners and admins — inside
 * the team the actor stands in. Another team's agent is not found, exactly as
 * a missing id (docs/standards/team-model.md → "The team is the data
 * boundary"); a system agent is found and refused with its own code.
 */
export const updateAgentAvatar = async (
  prisma: PrismaClient,
  agentId: string,
  actor: AgentEditActor & { teamId: string | null },
  avatarAttachmentId: string | null,
  avatarBackgroundColor?: AgentAvatarBackgroundColor,
): Promise<AgentRecord | null> => {
  const existing = await prisma.agent.findUnique({
    where: {
      id: agentId,
      organizationId: actor.organizationId,
      deletedAt: null,
      AND: [agentWorkingInTeamWhere(selectedTeamIdOf(actor))],
      siteAgentInstallation: conversableSiteAgentFilter(),
    },
    select: {
      id: true,
      organizationId: true,
      ownerUserId: true,
      systemManaged: true,
      visibility: true,
    },
  })
  if (!existing) {
    return null
  }
  // Refused in the service, not merely hidden by the route: a blueprint-managed
  // agent's face is part of its blueprint.
  if (existing.systemManaged) {
    throw new AgentEditAuthorityError(
      AGENT_EDIT_AUTHORITY_ERROR_CODES.SYSTEM_IMMUTABLE,
      'This agent is managed by Nessie itself and cannot be edited.',
    )
  }
  await assertAgentEditAuthority(prisma, actor, existing)

  const agent = await prisma.agent.update({
    where: {
      id: agentId, organizationId: actor.organizationId, deletedAt: null,
      AND: [agentWorkingInTeamWhere(selectedTeamIdOf(actor))],
      siteAgentInstallation: conversableSiteAgentFilter(),
    },
    data: {
      avatarAttachmentId,
      ...(avatarBackgroundColor !== undefined ? { avatarBackgroundColor } : {}),
    },
    include: {
      ownerPrincipal: agentOwnerPrincipalSelect(actor.organizationId),
      bindings: {
        orderBy: { createdAt: 'asc' },
        select: { channelId: true },
      },
      messages: {
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
        take: 1,
      },
      runs: {
        include: {
          toolCalls: {
            orderBy: { startedAt: 'desc' },
            select: {
              endedAt: true,
              startedAt: true,
              toolName: true,
            },
            take: 1,
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') return null
    throw error
  })

  return agent ? mapAgentRecord(agent) : null
}
