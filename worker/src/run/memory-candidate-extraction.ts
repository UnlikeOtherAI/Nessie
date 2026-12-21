import { loadConfig } from '@nessie/config'
import { Prisma, type PrismaClient } from '@prisma/client'
import type {
  ConsolidationCandidateExtractor,
  ConsolidationExtractionInput,
  ObserveConsolidation,
} from '@nessie/memory'
import {
  recordInferenceUsage,
  type LedgerIdentityService,
} from '@nessie/runtime'
import {
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTaskId,
  parseTeamId,
  parseThreadId,
  parseUserId,
  MemoryConsolidationExtractionSchema,
  reasoningEffortForAgentEffort,
  type AuthorizedActionContext,
  type MemoryConsolidationInferenceOrigin,
} from '@nessie/schemas'

import { runInferenceGraph } from './inference.js'
import { createProviderRequestHeadersResolver } from './inference-identity.js'
import { resolveUtilityModel } from './execute/utility-model.js'

const modelConfig = loadConfig().model

type ExtractionDeps = {
  ledgerIdentity?: LedgerIdentityService | null
  prisma: PrismaClient
  recordUsage?: typeof recordInferenceUsage
  resolveUtility?: typeof resolveUtilityModel
  runInference?: typeof runInferenceGraph
}

const actorContextFor = (
  origin: MemoryConsolidationInferenceOrigin,
): AuthorizedActionContext => ({
  actor: {
    actorId: origin.agentId,
    actorType: 'agent',
    roles: ['system'],
  },
  actionContext: {
    agentId: parseAgentId(origin.agentId),
    channelId: parseChannelId(origin.channelId),
    correlationId: origin.requestId,
    effectiveUserId: parseUserId(origin.userId),
    purpose: 'memory.consolidation.extract',
    requestId: origin.requestId,
    taskId: parseTaskId(origin.taskId),
    teamId: parseTeamId(origin.teamId),
    threadId: parseThreadId(origin.threadId),
  },
  tenant: {
    channelId: parseChannelId(origin.channelId),
    organizationId: parseOrganizationId(origin.organizationId),
    ...(origin.projectId ? { projectId: parseProjectId(origin.projectId) } : {}),
    teamId: parseTeamId(origin.teamId),
  },
})

const BASE_INSTRUCTION = [
  'Return one compact JSON object only. Prefer one well-supported candidate to a verbose list.',
  'Extract durable knowledge, experiences, decisions, procedures, templates, examples and preferences worth remembering.',
  'Judge meaning in the language used. Do not translate or romanize content.',
  'Every candidate must cite only message ids from the supplied messages.',
  'Return no candidate for a question answered by reading or restating an existing fact. Keep its original wording and date.',
  'The assistant repeating a fact is not independent confirmation. Extract only new durable evidence from the conversation.',
  'A failed or missing retrieval is a run-specific observation, not evidence that information never existed.',
  'Do not turn an assistant\'s inability to recall something into durable knowledge that it was never shared or saved.',
  'about names who or what the memory is about in a few words.',
  'A standing fact a person mentions in passing about themselves (what they are, have, need or cannot do,',
  'where and when they work) is durable even when the request was about something else. Give it a candidate of',
  'its own, apart from the task it came up in, brief but with its particulars, with subject person.',
  'At most one procedure. Procedures, templates and examples have content up to 1600 characters; other kinds 320.',
  'For procedure, template or example (learned documents), always provide non-null descriptor (<=200 chars),',
  'applicability (<=400 chars), uncertainty (0..1), provenance (observed, explicitly-confirmed or inferred),',
  'and procedure.toolNames (exact observed tool names, or [] if tool-free); omit these five fields for other kinds.',
  'existing holds memories the agent already has. For any kind, supersedes lists the ids in existing that this',
  'candidate replaces because a person reports a change or an observed outcome establishes that the old value or process no longer holds.',
  'Never list one that this candidate only adds to, makes an exception to, or is not about.',
  'Use only exact tool names in tools; do not invent a tool or infer success from the agent claiming it.',
  'Write content as Markdown with exact ## headings: Applicability, Inputs, Preconditions, Steps,',
  'Completion checks, Recovery, Evidence and limitations, in that order; every required section has a body.',
  'Nessie supplies the canonical HTML anchors. Do not spend output tokens writing anchor markup.',
  'Reserve space for that markup within the existing 1600-character final content limit.',
  'A template or example requires Applicability, Steps and Evidence and limitations only.',
  'For learned documents, content itself must have these complete sections; agentDocument and cardSlot must be null.',
  'Steps name exact observed backticked tools with expected observations; include only parameter names shown in the conversation or leave parameters unspecified so the reader checks the current tool schema—never invent parameter names.',
  'Never copy run-specific values into inputs or steps; evidence ids belong only in Evidence and limitations.',
  'For conventions such as folder paths, keep every observed non-secret literal slot binding once in original Evidence and limitations, even when Steps use parameters. Do not infer variation from one example. Generalised text removes private bindings.',
  'Preconditions say when to refuse; Recovery says when to stop. Generalised text must keep the same complete sections.',
  'For a preference, subject says whether it is about the person or about how the agent works;',
  'a person\'s cardSlot is form_of_address, language, tone or answer_format when it is one of those, else null;',
  'Preferences are recall data. Leave agentDocument null.',
]

const CANDIDATE_SCHEMA = {
  about: 'string',
  agentDocument: 'null',
  cardSlot: 'form_of_address | language | tone | answer_format | null',
  content: 'string',
  descriptor: 'non-null string (<=200 chars) for procedure/template/example; omit otherwise',
  applicability: 'non-null string (<=400 chars) for procedure/template/example; omit otherwise',
  uncertainty: 'number 0..1 for procedure/template/example; omit otherwise',
  provenance: 'observed | explicitly-confirmed | inferred for procedure/template/example; omit otherwise',
  supersedes: ['existing memory uuid'],
  procedure: { toolNames: ['exact observed tool names for procedure/template/example'] },
  importance: 'number from 0 to 1',
  kind: 'preference | knowledge | experience | procedure | template | example | decision',
  sourceMessageIds: ['message uuid'],
  subject: 'person | agent | other',
}

const LIMITS = { candidates: 4, contentCharacters: 320, procedureCharacters: 1600, sourceMessageIdsPerCandidate: 12 }

/**
 * The fixed half of the one consolidation call, identical on every call of its
 * kind so a provider caches it; only the conversation that follows changes.
 * A shared (team) agent's run is also classified in the same answer: whether
 * each candidate may be used in front of other people, whether it names
 * anything private to its source, and — for a procedure, template or example
 * useful to the team but specific — the generalised text. No second call.
 */
const FIXED_INSTRUCTIONS: Record<'classify' | 'plain', string> = {
  classify: JSON.stringify({
    instruction: [
      ...BASE_INSTRUCTION,
      'Also classify every candidate for the team. Nominate only reusable methods that can be verified independently.',
      'Never generalise personal preferences, customer facts, project decisions or raw incident histories into methods.',
      'usableInFrontOfOthers: could it be said to people who were not in this conversation without harm.',
      'namesPrivate: does it name any person, customer, project, amount, address or identifier from this conversation.',
      'generalised: only for a procedure, template or example that is useful to the team but specific —',
      'the same steps with every name, number, address and anything that could be misused removed; otherwise null.',
      'When in doubt, say it is not usable and give no generalised text.',
    ].join(' '),
    limits: LIMITS,
    outputSchema: {
      candidates: [{
        ...CANDIDATE_SCHEMA,
        generalised: 'string | null',
        namesPrivate: 'boolean',
        usableInFrontOfOthers: 'boolean',
      }],
    },
  }),
  plain: JSON.stringify({
    instruction: BASE_INSTRUCTION.join(' '),
    limits: LIMITS,
    outputSchema: { candidates: [CANDIDATE_SCHEMA] },
  }),
}

const extractionMessages = (input: ConsolidationExtractionInput) => [
  { content: FIXED_INSTRUCTIONS[input.classify ? 'classify' : 'plain'], role: 'system' as const },
  { content: JSON.stringify({ messages: input.messages, tools: input.tools ?? [], existing: input.existing ?? [] }),
    role: 'user' as const },
]

type InferenceInput = {
  origin: MemoryConsolidationInferenceOrigin
  sourceRunId: string
  observe?: ObserveConsolidation
}

export const createMemoryCandidateExtractor = (
  deps: ExtractionDeps, input: InferenceInput,
): ConsolidationCandidateExtractor => async extraction => {
  const parsed = await memoryInference(deps, input, () => extractionMessages(extraction))
  const validated = MemoryConsolidationExtractionSchema.safeParse(parsed)
  if (!validated.success) {
    input.observe?.({ stage: 'extraction', code: 'invalid_schema' })
    console.warn('[worker.memory] Refused invalid extraction candidates', { sourceRunId: input.sourceRunId,
      issues: validated.error.issues.slice(0, 4).map(issue => ({ code: issue.code, path: issue.path })) })
    return { candidates: [] }
  }
  return validated.data
}

/** The source agent's private consolidation context, metered on the original launch. */
export const createPracticeInference = (deps: ExtractionDeps, input: InferenceInput, agentId: string) =>
  async (instruction: string, data: unknown) => memoryInference(deps, input, () => [
    { role: 'system', content: instruction }, { role: 'user', content: JSON.stringify(data) },
  ], parseAgentId(agentId))

const memoryInference = async (
  deps: ExtractionDeps,
  input: InferenceInput,
  buildMessages: () => ReturnType<typeof extractionMessages>,
  agentId = input.origin.agentId,
): Promise<unknown> => {
  input.observe?.({ stage: 'extraction', code: 'checking_source' })
  const capturedPersonalHistory = await deps.prisma.run.findFirst({ where: { threadId: input.origin.threadId,
    thread: { channel: { organizationId: input.origin.organizationId } },
    personalInferenceSnapshot: { not: Prisma.DbNull } }, select: { personalInferenceSnapshot: true } })
  if (capturedPersonalHistory) {
    input.observe?.({ stage: 'source', code: 'personal_history' })
    return { candidates: [] }
  }
  const sourceRun = await deps.prisma.run.findFirst({ where: { id: input.sourceRunId,
    thread: { channel: { organizationId: input.origin.organizationId } } },
    select: { personalInferenceSnapshot: true } })
  // Optional extraction must not read/send personal inputs through deployment decision or utility clients.
  if (!sourceRun || sourceRun.personalInferenceSnapshot != null) {
    input.observe?.({ stage: 'source', code: sourceRun ? 'personal_history' : 'missing_run' })
    return { candidates: [] }
  }
  const context = actorContextFor({ ...input.origin, agentId })
  // Memory work is the organisation's spend, including memory derived from a
  // run on a person's own model: the source team's Low tier, never the source
  // run's pin. A residency with no model extracts nothing.
  input.observe?.({ stage: 'extraction', code: 'resolving_model' })
  const target = await (deps.resolveUtility ?? resolveUtilityModel)(deps.prisma, {
    organizationId: input.origin.organizationId, teamId: input.origin.teamId ?? null,
  }, 'low')
  if (!target) {
    input.observe?.({ stage: 'extraction', code: 'no_utility_model' })
    return { candidates: [] }
  }
  input.observe?.({ stage: 'extraction', code: 'provider_call' })
  const result = await (deps.runInference ?? runInferenceGraph)(deps.prisma, {
    actorContext: context,
    agent: {
      id: agentId,
      model: target.model,
      provider: target.provider,
      routingProfileId: null,
    },
    baseMessages: buildMessages(),
    modelConfig,
    organizationId: input.origin.organizationId,
    reasoningEffort: reasoningEffortForAgentEffort(target.effort),
    responseFormat: { type: 'json_object' },
    requestHeadersForProvider: createProviderRequestHeadersResolver({
      attribution: input.origin,
      ledgerIdentity: deps.ledgerIdentity,
    }),
  })

  // Meter even a refused result. Retrying transport failures is useful;
  // repeating the same completed, invalid proposal is not a recovery strategy.
  input.observe?.({ stage: 'extraction', code: 'metering' })
  await (deps.recordUsage ?? recordInferenceUsage)(deps.prisma, {
    attribution: input.origin,
    invocations: result.invocations,
  })
  if (result.status !== 'completed' || typeof result.finalAnswer !== 'string') {
    input.observe?.({ stage: 'extraction', code: 'incomplete_response' })
    throw new Error('Memory extraction inference did not complete')
  }
  let parsed: unknown
  try { parsed = parseMemoryExtractionJson(result.finalAnswer) } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    input.observe?.({ stage: 'extraction', code: 'invalid_json' })
    console.warn('[worker.memory] Refused malformed extraction JSON', { sourceRunId: input.sourceRunId })
    return { candidates: [] }
  }
  return parsed
}


/** Accept one complete JSON code fence; surrounding prose and malformed JSON still fail closed. */
export const parseMemoryExtractionJson = (output: string): unknown => {
  const text = output.trim()
  const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/iu.exec(text)
  const parsed: unknown = JSON.parse(fence?.[1] ?? text)
  if (parsed && typeof parsed === 'object' && 'candidates' in parsed && Array.isArray(parsed.candidates)) {
    for (const candidate of parsed.candidates) {
      if (!candidate || typeof candidate !== 'object'
        || ['procedure', 'template', 'example'].includes(candidate.kind)) continue
      // Local writers sometimes fill the displayed learned-document fields with
      // blanks even though the instructions say to omit them for plain facts.
      // Required procedural fields keep their strict validation downstream.
      for (const key of ['descriptor', 'applicability', 'procedure', 'uncertainty', 'provenance', 'supersedes']) {
        if (candidate[key] === null) delete candidate[key]
        if (typeof candidate[key] === 'string' && !candidate[key].trim()) delete candidate[key]
      }
    }
  }
  return parsed
}
