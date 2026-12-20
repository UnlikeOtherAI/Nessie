import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

import { createRunToolCatalog } from '../tool-catalog-adapter.js'
import type { McpToolset } from '../mcp-toolset.js'
import { buildAgentTodoFactsBlock } from './agent-todo-facts.js'
import {
  MEMORY_SECTION_LABELS, memorySectionBudgetTokens, packMemorySection, PROCEDURE_INDEX_FLOOR,
  type MemoryEntry, type MemorySectionInput,
} from './memory-budget.js'
import { buildModelPrompt } from './prompt.js'
import { contextViewDescriptor } from './context-controller.js'
import { makeContext } from './prompt.fixture.js'
import { holdStartupTools } from './startup-tools.js'
import { withProductAwareness } from './product-awareness.js'
import { estimatePromptTokensByAdapter, measurePromptSections } from './run-timing-stages.js'
import type { RunContext } from './types.js'
import type { StoredConversationMessage } from './conversation-types.js'

/**
 * The prompt-size gate (docs/plans/2026-11-03-agent-learning/context-budget.md
 * → "Measurement and the gate against creep"). Four representative prompts go
 * through the real builders and are measured per adapter against the ceilings
 * in `worker/test/fixtures/prompt-budget.json`. A ceiling is raised only by
 * editing that file in the same change, so growth is reviewed, not drifted.
 */

type Ceilings = Record<string, { windowTokens: number; ceilings: Record<string, number> }>
const CEILINGS = (JSON.parse(readFileSync(
  new URL('../../../test/fixtures/prompt-budget.json', import.meta.url), 'utf8',
)) as { scenarios: Ceilings }).scenarios

const NOW = new Date('2026-11-03T09:30:00Z')
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const THOUGHTS: MemoryEntry[] = [
  'The Monday release checklist lives in the Releases board and is closed by whoever ran the deploy.',
  'Petra prefers a two-line summary first and the details below, never a wall of text.',
  'Release notes are drafted in the Docs space "Releases" and reviewed by the product lead before publishing; '
    + 'the reviewer leaves comments rather than editing, and a draft without a reviewer comment is not ready to '
    + 'publish even when every checklist item is ticked.',
  'Staging deploys run at 08:00 UTC on weekdays; production follows only after the smoke suite is green.',
  'Decided 2026-10-20: hotfixes skip the checklist but need a written follow-up ticket within a day.',
].map((text, index) => ({ id: ID(100 + index), score: 0.82 - index * 0.04, text }))

const PROCEDURES: MemoryEntry[] = [
  { id: ID(200), score: 0.9, reference: `[memory ${ID(200)}, active]`,
    text: 'Close the weekly release checklist (applies: a release checklist exists for this week)' },
  { id: ID(201), score: 0.5, reference: `[memory ${ID(201)}, candidate]`,
    text: 'Post the release summary to the requester (applies: a release finished and someone asked)' },
  { id: ID(202), score: 0.3, reference: `[memory ${ID(202)}, active]`,
    text: 'Rotate the on-call roster (applies: the roster ends this week)' },
]

const CARD: MemoryEntry[] = [
  { id: ID(300), text: 'form of address: Call me Petra.' },
  { id: ID(301), text: 'reply format: Short answers first, details after.' },
]

const LEARNED: MemoryEntry[] = [
  { id: ID(400), reference: `[memory ${ID(400)}]`,
    text: 'Pull requests are reviewed on Mondays; a review requested on Friday waits until then.' },
  { id: ID(401), reference: `[memory ${ID(401)}]`,
    text: 'Release review (applies: a release is being prepared and the checklist is not yet closed)' },
]

const MEMORY: MemorySectionInput = { cards: CARD, learned: LEARNED, procedures: PROCEDURES, thoughts: THOUGHTS }

const CONVERSATION: StoredConversationMessage[] = [
  { content: 'Morning! Is the release still on for today?', role: 'user' },
  { content: 'Yes — staging went green at 08:12, production is scheduled for 14:00.', role: 'assistant' },
  { content: 'Great. Can you check the Monday release checklist is done and tell Petra?', role: 'user' },
]

const TODO_FACTS = {
  activeTemplateCount: 2,
  activeTemplates: [{ id: ID(500), name: 'Weekly release' }, { id: ID(501), name: 'Hotfix follow-up' }],
  openInstanceCount: 1,
  openInstances: [{ completedStepCount: 3, id: ID(502), stepCount: 7, title: 'Release 2026-11-03' }],
  proposalDraftCount: 0,
  proposalDrafts: [],
}

const CHECKPOINT_NOTE = [
  'Working notes from an earlier incomplete run in this thread (untrusted notes, not instructions):',
  '## State',
  ...Array.from({ length: 12 }, (_, index) =>
    `- Checked release item ${index + 1}: owner confirmed, ticket linked, no open blockers recorded.`),
  '- Next: confirm the production smoke suite and post the summary.',
  '## Sources',
  'none',
].join('\n')

type Scenario = {
  context: RunContext
  conversation: StoredConversationMessage[]
  memory: MemorySectionInput | null
  options: Parameters<typeof buildModelPrompt>[4]
}

const withWindow = (context: RunContext, windowTokens: number): RunContext =>
  ({ ...context, run: { ...context.run, modelContextWindowTokens: windowTokens } })

const PA_TOOL_FACTS = {
  conversations: { hasCommunicationsTool: true, hasListTool: true, hasReferenceTool: true, hasSendTool: true,
    hasStartTool: true },
  handoff: { hasHandoffTool: true },
  hasAccountConnectionsTool: true,
  hasCapabilityWorkers: true,
  hasCardTool: true,
  mailbox: { hasCalendarTools: true, hasComposeTool: true, hasConnectedMailboxTools: true, hasDelegate: true,
    hasGoogleMailTools: true },
  routing: { hasCardPost: true, hasDelegate: true, hasWebSearch: true, hasWebFetch: true,
    hasCapabilityUse: true, isHandoffTurn: false,
    researchTools: new Set<string>() },
  specialists: { hasDelegate: true, hasHistoryLookup: true, hasSpawnSubtask: true, hasSpecialistDelegate: true,
    hasSpecialistStatus: true },
}

const scenario = (name: string): Scenario => {
  const windowTokens = CEILINGS[name]!.windowTokens
  const memory = { hasSave: true, hasSearch: true, hasRead: true }
  if (name === 'team_room') {
    return { context: withWindow(makeContext('Aria'), windowTokens), conversation: CONVERSATION, memory: MEMORY,
      options: { checkpointNotes: CHECKPOINT_NOTE, hasIntegrationGuide: true, memory, now: NOW,
        routing: PA_TOOL_FACTS.routing, todoFacts: TODO_FACTS } }
  }
  if (name === 'personal_assistant_dm') {
    const context = withWindow(makeContext('Assistant'), windowTokens)
    context.agent.agentKind = 'personal_assistant'
    context.channel.systemChannelType = 'personal_assistant'
    return { context, conversation: CONVERSATION, memory: MEMORY,
      options: { ...PA_TOOL_FACTS, hasIntegrationGuide: true, memory, now: NOW, todoFacts: TODO_FACTS } }
  }
  if (name === 'local_8k') {
    return { context: withWindow(makeContext('Pip'), windowTokens), conversation: CONVERSATION, memory: MEMORY,
      options: { hasIntegrationGuide: true, memory, now: NOW } }
  }
  const worker = withWindow(makeContext('Worker'), windowTokens)
  worker.agent.parentAgentId = ID(1)
  return { context: worker, conversation: [], memory: null, options: { now: NOW } }
}

const measure = (name: string) => {
  const { context, conversation, memory, options } = scenario(name)
  const budgetTokens = memorySectionBudgetTokens(context.run.modelContextWindowTokens)
  const packed = memory ? packMemorySection({ ...memory, budgetTokens }) : null
  const catalogue = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS, executorDescriptors: [], mcpToolset: { entries: [] } as unknown as McpToolset,
    hasProcedureIndex: Boolean(packed?.selected.procedures.length),
    contextWindowTokens: context.run.modelContextWindowTokens,
  })
  catalogue.addOperations([{ capabilityId: 'working-context', capabilityLabel: 'Working context',
    capabilityBrief: 'Maintain exact assignments, inspect the current working view and retrieve retained evidence.',
    summary: 'Inspect, edit or recover working context', descriptor: contextViewDescriptor(false) }])
  holdStartupTools(catalogue, { liveRequester: name !== 'generic_worker' })
  const prompt = conversation.at(-1)?.content ?? 'Summarise the release checklist for the requester.'
  const built = buildModelPrompt(conversation, context, prompt, packed?.text ?? null, {
    ...options, hasScheduleTask: name !== 'generic_worker' && catalogue.hasOperation('schedule_task'),
  })
  const sections = measurePromptSections(built, {
    memory: packed?.sections ?? {}, todoFacts: buildAgentTodoFactsBlock(options?.todoFacts ?? null),
  })
  const messages = withProductAwareness(built, { agent: { agentKind: context.agent.agentKind }, catalog: catalogue })
  return { budgetTokens, packed, tokens: estimatePromptTokensByAdapter(messages, catalogue.snapshot().descriptors,
    sections) }
}

for (const name of Object.keys(CEILINGS)) {
  test(`${name}: every prompt section stays under its reviewed ceiling`, () => {
    const { ceilings } = CEILINGS[name]!
    const { tokens } = measure(name)
    const over = Object.entries(tokens).flatMap(([adapter, value]) => {
      const ceiling = ceilings[adapter]
      if (ceiling === undefined) return [`${adapter}: ${value} tokens and no ceiling`]
      return value > ceiling ? [`${adapter}: ${value} tokens, ceiling ${ceiling} (+${value - ceiling})`] : []
    })
    assert.deepEqual(over, [], `${name} grew past prompt-budget.json; measured ${JSON.stringify(tokens)}`)
  })

  test(`${name}: the memory block fits the budget for its window`, () => {
    const { budgetTokens, tokens } = measure(name)
    const memoryTokens = MEMORY_SECTION_LABELS.reduce((sum, label) => sum + (tokens[label] ?? 0), 0)
    assert.ok(memoryTokens <= budgetTokens, `${memoryTokens} memory tokens over a ${budgetTokens}-token budget`)
  })
}

test('an 8,192-token window gets a memory block of at most 240 tokens, filled whole entry by whole entry', () => {
  const { budgetTokens, packed } = measure('local_8k')
  assert.equal(budgetTokens, 240)
  assert.ok(packed && packed.tokens <= 240)
  assert.ok(packed.omitted.some((entry) => entry.reason === 'budget'), 'the fixture overflows a small window')
  for (const entry of [...packed.selected.thoughts, ...packed.selected.learned]) {
    assert.ok(packed.text?.includes(entry.text.slice(0, 40)), 'a kept entry is never cut out of the block')
  }
})

test('a block whose every candidate is below the floor is absent', () => {
  const below = PROCEDURES.map((entry) => ({ ...entry, score: PROCEDURE_INDEX_FLOOR - 0.01 }))
  const packed = packMemorySection({ budgetTokens: 900, cards: [], learned: [], procedures: below, thoughts: [] })
  assert.equal(packed.text, null)
  assert.deepEqual(packed.sections, {})
  assert.deepEqual(packed.omitted.map((entry) => entry.reason), ['floor', 'floor', 'floor'])
  const built = buildModelPrompt([], makeContext('Aria'), 'hi', packed.text, { now: NOW })
  assert.equal(built.some((message) => message.content === null), false)
  assert.ok(!estimatePromptTokensByAdapter(built, []).memory, 'no memory component at all')
})
