import { readWorkerPersonNames, readWorkerTeamDescriptor } from '../authority/team-directory.js'
import { requireAdmittedTeamScope, TeamScopeError } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { deepCrmToolClassFromMetadata } from '@nessie/mcp-manage'
import {
  deepCrmToolArguments,
  resolveDeepCrmPerson,
  type DeepCrmPerson,
  type LedgerAttribution,
  type OriginalMcpExecution,
  type UoaOrgRequestDeps,
} from '@nessie/runtime'
import {
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmSyncStateSchema,
  type AuthorizedActionContext,
  type DeepCrmGuideText,
  type DeepCrmToolClass,
} from '@nessie/schemas'

import {
  callDeepCrmSigned,
  recordDeepCrmSources,
  type DeepCrmCallContext,
  type DeepCrmRealtime,
  type DeepCrmRunFacts,
  type DeepCrmTeamFacts,
  type DeepCrmToolResult,
} from './deepcrm-call.js'
import {
  continueDeepCrmCall,
  loadDeepCrmContinuation,
  type DeepCrmContinuationInput,
  type DeepCrmRowFreshness,
  type LoadedDeepCrmContinuation,
} from './deepcrm-continuation.js'
import { requestDeepCrmDecision } from './deepcrm-mrtr.js'
import {
  deepCrmGrantGoneSentence,
  deepCrmIdentityRefusedSentence,
  deepCrmPersonLabel,
  deepCrmPolicyDeniedSentence,
  deepCrmRefusalSentence,
  deepCrmToolCallIdRequiredSentence,
  deepCrmToolChangedSentence,
  deepCrmUnreachableSentence,
  deepCrmUnsupportedInputSentence,
  type DeepCrmRefusal,
} from './deepcrm-refusal-copy.js'
import {
  DEEP_CRM_TASK_TOOL_INPUT_SCHEMA,
  DEEP_CRM_TASK_TOOLS,
  dispatchDeepCrmTaskTool,
  type DeepCrmTaskCaller,
  type DeepCrmTaskMethod,
} from './deepcrm-task-tools.js'
import { callDeepCrmTool, type DeepCrmConnection, type DeepCrmToolCaller } from './deepcrm-transport.js'
import type { ConsumedSourceSink } from './execute/disclosure-basis.js'
import type { McpToolEntry } from './mcp-toolset.js'
import { summarizeToolInput } from './tool-util.js'
import { captureOriginalDeepCrmCall } from './deepcrm-original-call.js'

/**
 * A run's DeepCRM tools (docs/plans/2026-09-28-deepcrm-agent-tools/identity-and-forwarding.md):
 * which of the managed DeepCRM rows the run may hold — only when there is one
 * person it acts for, signed in to the connector's team — and how each of
 * their calls is forwarded. `buildMcpToolset` owns exposure (grants and
 * scope decide, exactly as for any connector); this module owns the person,
 * the forwarding, the approval round trip and the three Task follow-ups.
 */

/** What run setup hands the toolset for DeepCRM. Absent: every DeepCRM row is withheld as `unavailable`. */
export type DeepCrmRunOptions = {
  connection: DeepCrmConnection | null
  run: DeepCrmRunFacts
  /** The decided approval this run continues, from `actorContext.approval`. */
  continuation?: DeepCrmContinuationInput | null
  realtime?: DeepCrmRealtime
  /** Test seams for the two network calls. */
  callTool?: DeepCrmToolCaller
  callTask?: DeepCrmTaskCaller
  /** Directory network I/O only; the retained original source and fixed AUTH subject resolution stay mandatory. */
  directoryDeps?: UoaOrgRequestDeps
}

/** How a toolset entry belongs to DeepCRM: one of its tools, a Task follow-up, or a continuation's own call. */
export type DeepCrmEntryFacts = DeepCrmToolClass & { role: 'tool' | 'task' | 'continuation' }

/** What the catalog and the routing block read about the DeepCRM tools a run holds. */
export type DeepCrmToolsetFacts = {
  personName: string
  teamName: string
  guides: DeepCrmGuideText[]
  /** DeepCRM's tools the run holds, original name → the name the model calls, in allocation order. */
  tools: ReadonlyMap<string, string>
  /** How many of DeepCRM's groups those tools come from. */
  groupCount: number
  holdsExplicit: boolean
  /** The Task follow-ups' exposed names. */
  taskToolNames: readonly string[]
}

type DeepCrmRowInput = { teamId: string; instanceId: string; originalToolName: string; metadata: unknown;
  registryEntryId: string; fingerprint: string }

type TeamState = DeepCrmTeamFacts & { resolution: { person: DeepCrmPerson } | { refusal: DeepCrmRefusal } }

type Freshness = (call: { registryEntryId: string; tool: string; fingerprint: string }) => Promise<DeepCrmRowFreshness>

export type DeepCrmRowTarget = {
  registryEntryId: string
  originalToolName: string
  exposedName: string
  fingerprint: string
  teamId: string
}

const guidesOf = (metadata: unknown): DeepCrmGuideText[] => {
  const state = DeepCrmSyncStateSchema.safeParse(metadata)
  return state.success ? state.data.sync.guides : []
}

export const prepareDeepCrmRun = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    actorContext: AuthorizedActionContext
    agentId: string
    attribution: LedgerAttribution
    consumedSources?: ConsumedSourceSink
    rows: DeepCrmRowInput[]
    originalExecution: OriginalMcpExecution
    options?: DeepCrmRunOptions
  },
) => {
  const { actorContext, options } = input
  const identity = options?.connection?.identity ?? null
  const continuation = options?.continuation
    ? await loadDeepCrmContinuation(prisma, {
      organizationId: input.organizationId, continuation: options.continuation,
    })
    : null
  const teamIds = [...new Set(input.rows.map((row) => row.teamId))].sort()
  const scope = requireAdmittedTeamScope()
  if (scope.organizationId !== input.organizationId || teamIds.some((teamId) => teamId !== scope.teamId)) {
    throw new TeamScopeError('The DeepCRM catalogue is outside the original team.')
  }
  const descriptor = teamIds.length === 0 ? null : await readWorkerTeamDescriptor(options?.directoryDeps)
  const enablements = teamIds.length === 0 ? [] : await prisma.productTeamEnablement.findMany({
    where: { organizationId: input.organizationId, productSlug: DEEP_CRM_PRODUCT_SLUG, enabled: true,
      teamId: { in: teamIds } },
    select: {
      teamId: true, externalOrgId: true, externalTeamId: true, metadata: true,
    },
  })
  const { actor } = actorContext
  const effectiveUserId = actorContext.actionContext.effectiveUserId ?? null
  const personUserId = actor.actorType === 'user' ? actor.actorId : effectiveUserId
  const userIds = [...new Set([personUserId, effectiveUserId, actor.actorType === 'user' ? actor.actorId : null]
    .filter((id): id is string => Boolean(id)))]
  const names = (input.rows.length === 0 && !continuation) ? new Map<string, string>()
    : await readWorkerPersonNames(userIds, options?.directoryDeps)
  const nameOf = (userId: string | null, fallback: string) =>
    deepCrmPersonLabel(userId ? names.get(userId) : null, fallback)
  const personName = nameOf(personUserId, 'the person you act for')

  const teams = new Map<string, TeamState>()
  for (const enablement of enablements) {
    const instanceId = input.rows.find((row) => row.teamId === enablement.teamId)?.instanceId
    if (!instanceId || !descriptor || enablement.teamId !== descriptor.id
      || enablement.externalOrgId !== descriptor.externalOrgId
      || enablement.externalTeamId !== descriptor.externalTeamId
      || !enablement.externalOrgId || !enablement.externalTeamId) continue
    const team = { externalOrgId: enablement.externalOrgId, externalTeamId: enablement.externalTeamId }
    teams.set(enablement.teamId, {
      teamId: enablement.teamId, teamName: descriptor.name, instanceId, ...team,
      guides: guidesOf(enablement.metadata),
      resolution: identity ? resolveDeepCrmPerson(actorContext, team) : { refusal: 'unavailable' },
    })
  }
  // One DeepCRM team per run: the person's UOA identity is active in one team.
  const heldTeam = [...teams.values()].find((team) => 'person' in team.resolution) ?? null
  let refusal: { refusal: DeepCrmRefusal; team: TeamState } | null = null
  const held = new Map<string, string>()
  const heldGroups = new Set<string>()
  let holdsExplicit = false
  const taskToolNames: string[] = []

  const signing = identity && options?.connection
    ? { identity, mcpUrl: options.connection.mcpUrl, run: options.run }
    : null
  const callContext = async (team: DeepCrmTeamFacts, via: NonNullable<typeof signing>,
    target: { registryEntryId: string; tool: string; fingerprint: string }): Promise<DeepCrmCallContext> => {
    const originalCall = await captureOriginalDeepCrmCall({ prisma, organizationId: input.organizationId,
      agentId: input.agentId, actorContext, execution: input.originalExecution, run: via.run, team,
      mcpUrl: via.mcpUrl, target })
    return { prisma, organizationId: input.organizationId, agentId: input.agentId, actorContext,
      attribution: input.attribution, consumedSources: input.consumedSources, identity: via.identity,
      mcpUrl: via.mcpUrl, callTool: options?.callTool ?? callDeepCrmTool, run: via.run, team,
      originalExecution: input.originalExecution, originalCall,
      ...(options?.realtime ? { realtime: options.realtime } : {}) }
  }

  /** The person the call is for, re-resolved at every dispatch (the run's identity is what signs). */
  const personFor = (team: DeepCrmTeamFacts) => resolveDeepCrmPerson(actorContext, team)

  const refusalText = (reason: DeepCrmRefusal, team: DeepCrmTeamFacts): string => deepCrmRefusalSentence(reason, {
    person: personName,
    principal: nameOf(effectiveUserId, 'the person this assistant works for'),
    poster: actor.actorType === 'user' ? nameOf(actor.actorId, 'somebody else') : 'somebody else',
    team: team.teamName,
  })

  const unavailable = (args: Record<string, unknown>): DeepCrmToolResult => ({
    inputSummary: summarizeToolInput(args),
    output: deepCrmRefusalSentence('unavailable', { person: personName, team: '' }),
    success: false,
  })

  const dispatchContinuation = async (
    loaded: LoadedDeepCrmContinuation,
    freshness: Freshness,
  ): Promise<DeepCrmToolResult> => {
    if (!signing) return unavailable(loaded.resume.args)
    const team: DeepCrmTeamFacts = {
      teamId: loaded.context.teamId,
      teamName: loaded.context.teamName,
      instanceId: loaded.resume.instanceId,
      externalOrgId: loaded.resume.externalOrgId,
      externalTeamId: loaded.resume.externalTeamId,
      guides: [],
    }
    return continueDeepCrmCall(await callContext(team, signing, { registryEntryId: loaded.resume.registryEntryId,
      tool: loaded.resume.tool, fingerprint: loaded.resume.descriptorFingerprint }), {
      continuation: loaded,
      freshness,
      requester: { userId: loaded.context.requesterUserId, name: loaded.context.requesterName },
    })
  }

  const dispatchTask = async (
    team: TeamState,
    method: DeepCrmTaskMethod,
    args: Record<string, unknown>,
    toolCallId: string | undefined,
  ): Promise<DeepCrmToolResult> => {
    const resolved = personFor(team)
    if (!signing) return unavailable(args)
    if ('refusal' in resolved) {
      return { inputSummary: summarizeToolInput(args), output: refusalText(resolved.refusal, team), success: false }
    }
    const originalToolName = held.keys().next().value
    const row = input.rows.find((entry) => entry.originalToolName === originalToolName && entry.teamId === team.teamId)
    if (!row) throw new TeamScopeError('The original DeepCRM task capability has retired.')
    return dispatchDeepCrmTaskTool(await callContext(team, signing, { registryEntryId: row.registryEntryId,
      tool: row.originalToolName, fingerprint: row.fingerprint }), {
      method, args, toolCallId,
      signer: { subject: resolved.person.identity.subject, tokenVersion: resolved.person.identity.tokenVersion },
      person: { userId: resolved.person.userId, name: personName },
      ...(options?.callTask ? { callTask: options.callTask } : {}),
    })
  }

  return {
    /** DeepCRM's own names, reserved against every other connector's namesakes. */
    managedNames: [...new Set(input.rows.map((row) => row.originalToolName))],

    /**
     * May the run hold this exposed DeepCRM row? No team switch on, or a
     * person refusal (recorded for the prompt), withholds it.
     */
    admit: (row: DeepCrmRowInput): DeepCrmEntryFacts | null => {
      const team = teams.get(row.teamId)
      if (!team) return null
      if ('refusal' in team.resolution) {
        refusal ??= { refusal: team.resolution.refusal, team }
        return null
      }
      if (team.teamId !== heldTeam?.teamId) return null
      const toolClass = deepCrmToolClassFromMetadata(row.metadata)
      holdsExplicit ||= toolClass.access === 'explicit'
      heldGroups.add(toolClass.group?.id ?? '')
      return { ...toolClass, role: 'tool' }
    },

    /** Record an admitted row under the name the allocator gave it. */
    hold: (originalToolName: string, exposedName: string) => { held.set(originalToolName, exposedName) },

    /**
     * After every row: the Task follow-ups when the run holds any DeepCRM
     * tool, and a continuation's own call when its tool is no longer offered
     * (so its dispatch can say so and settle the approval).
     */
    complete: (entries: McpToolEntry[], allocate: (name: string, managed: boolean) => string): void => {
      if (heldTeam && held.size > 0) {
        for (const tool of DEEP_CRM_TASK_TOOLS) {
          const exposedName = allocate(tool.name, true)
          taskToolNames.push(exposedName)
          entries.push({
            registryEntryId: `deep-crm-task:${heldTeam.instanceId}:${tool.name}`,
            originalToolName: tool.name, exposedName, title: tool.title, description: tool.description,
            inputSchema: DEEP_CRM_TASK_TOOL_INPUT_SCHEMA, instanceId: heldTeam.instanceId,
            connectorLabel: 'DeepCRM', scopeType: 'team', scopeId: heldTeam.teamId,
            deepCrm: { group: null, access: 'standard', role: 'task' },
          })
        }
      }
      const resume = continuation?.resume
      if (resume && continuation.context && !entries.some((entry) => entry.exposedName === resume.exposedName)) {
        entries.push({
          registryEntryId: resume.registryEntryId, originalToolName: resume.tool, exposedName: resume.exposedName,
          // The frozen call carries no title; a person reads its tool's name.
          title: resume.tool,
          description: 'The DeepCRM call a person decided on, re-issued once.', inputSchema: { type: 'object' },
          instanceId: resume.instanceId, connectorLabel: 'DeepCRM', scopeType: 'team',
          scopeId: continuation.context.teamId,
          deepCrm: { group: null, access: 'explicit', role: 'continuation' },
        })
      }
    },

    facts: (): DeepCrmToolsetFacts | null => heldTeam && held.size > 0
      ? {
          personName, teamName: heldTeam.teamName, guides: heldTeam.guides, tools: held,
          groupCount: heldGroups.size, holdsExplicit, taskToolNames,
        }
      : null,

    /** Why a run in reach of DeepCRM tools holds none, for the prompt; null when it holds them or none was in reach. */
    refusalSentence: (): string | null =>
      held.size > 0 || !refusal ? null : refusalText(refusal.refusal, refusal.team),

    /**
     * The calls that are DeepCRM's own rather than a row's: the approval
     * continuation's prepared call and the Task follow-ups. Null for any other.
     */
    dispatchOwn: async (
      exposedName: string,
      args: Record<string, unknown>,
      toolCallId: string | undefined,
      freshness: Freshness,
    ): Promise<DeepCrmToolResult | null> => {
      if (continuation && toolCallId === continuation.toolCallId
        && exposedName === continuation.resume.exposedName) {
        return dispatchContinuation(continuation, freshness)
      }
      const taskIndex = taskToolNames.indexOf(exposedName)
      const task = DEEP_CRM_TASK_TOOLS[taskIndex]
      if (!task || !heldTeam) return null
      return dispatchTask(heldTeam, task.method, args, toolCallId)
    },

    dispatchRow: async (
      target: DeepCrmRowTarget,
      args: Record<string, unknown>,
      toolCallId: string | undefined,
      freshness: Freshness,
    ): Promise<DeepCrmToolResult> => {
      const inputSummary = summarizeToolInput(args)
      const answer = (output: string, success = false): DeepCrmToolResult => ({ inputSummary, output, success })
      const team = teams.get(target.teamId)
      if (!team || !signing) return unavailable(args)
      const fresh = await freshness({
        registryEntryId: target.registryEntryId, tool: target.originalToolName, fingerprint: target.fingerprint,
      })
      if (fresh === 'changed') return answer(deepCrmToolChangedSentence(target.originalToolName))
      if (fresh === 'not_granted') return answer(deepCrmGrantGoneSentence(target.originalToolName, input.agentId))
      const resolved = personFor(team)
      if ('refusal' in resolved) return answer(refusalText(resolved.refusal, team))
      if (!toolCallId?.trim()) return answer(deepCrmToolCallIdRequiredSentence())

      const ctx = await callContext(team, signing, { registryEntryId: target.registryEntryId,
        tool: target.originalToolName, fingerprint: target.fingerprint })
      const frozen = deepCrmToolArguments(args)
      const { person } = resolved
      const call = await callDeepCrmSigned(ctx, {
        signer: { subject: person.identity.subject, tokenVersion: person.identity.tokenVersion },
        tool: target.originalToolName, args: frozen, toolCallId,
      })
      if (!call.ok) {
        return answer(call.failure.kind === 'identity'
          ? deepCrmIdentityRefusedSentence(personName, team.teamName)
          : deepCrmUnreachableSentence(call.failure.reason))
      }
      const outcome = call.answer
      await recordDeepCrmSources(ctx, outcome.kind === 'complete' || outcome.kind === 'error'
        ? outcome.structured : null, person.userId)
      switch (outcome.kind) {
        case 'complete':
          return answer(outcome.output, true)
        case 'error':
          return answer(outcome.code === 'POLICY_DENIED'
            ? `${outcome.output}\n${deepCrmPolicyDeniedSentence(personName)}`
            : outcome.output)
        case 'input_required':
          return requestDeepCrmDecision(ctx, {
            requester: { userId: person.userId, name: personName },
            call: {
              registryEntryId: target.registryEntryId, descriptorFingerprint: target.fingerprint,
              tool: target.originalToolName, exposedName: target.exposedName, args: frozen, toolCallId,
            },
            request: outcome.request,
          })
        case 'unsupported_input':
          return answer(deepCrmUnsupportedInputSentence(target.originalToolName))
      }
    },
  }
}

export type DeepCrmRun = Awaited<ReturnType<typeof prepareDeepCrmRun>>
