import assert from 'node:assert/strict'
import { BUILTIN_TOOL_DEFINITIONS, type ProviderMessage } from '@nessie/runtime'
import { runAgenticLoop } from '../../src/run/agentic-loop.js'
import { budget, finalAnswerInference, noopCallbacks } from '../../src/run/agentic-loop.fixture.js'
import { buildModelPrompt } from '../../src/run/execute/prompt.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { dispatchPlatformSkillTool } from '../../src/run/platform-skill-tools.js'
import { createRunToolCatalog } from '../../src/run/tool-catalog-adapter.js'
import { resolveAgentTools } from '../../src/run/tool-policy.js'
import { APPLIED_ANSWER, REFERENCE_BODY, ROOT_BODY, skillRead,
  type SkillBehaviorFixture, type SkillCondition } from './platform-skill-behavior.fixture.js'

type ScriptedCall = { name: string; args: Record<string, unknown> }
type ScriptedStep = (messages: ProviderMessage[]) => ScriptedCall | string
export type CataloguePage = { data: Array<{ id: string; name: string; releaseId: string }>;
  meta: { hasMore: boolean; nextCursor: string | null; discovery: { query: string | null;
    returned: number; recovery: { query: null; cursor: null } | null } } }
export const lastTool = (messages: ProviderMessage[]): string => {
  const result = messages.filter(message => message.role === 'tool').at(-1)
  assert.ok(result, 'the prior SCRIPTED call must have returned a real tool result')
  assert.ok(typeof result.content === 'string')
  return result.content
}
const call = (name: string, args: Record<string, unknown> = {}): ScriptedCall => ({ name, args })
const loadReaders = () => call('tool_catalog', { action: 'load', operationIds: ['skills_list', 'skill_read'] })

/** Real loop and reads; decisions and final wording are SCRIPTED, never a semantic evaluation. */
export const runScriptedSkillSteps = async (fixture: SkillBehaviorFixture, context: RunContext,
  request: string, steps: ScriptedStep[]) => {
  const resolved = resolveAgentTools(new Set(['skills_list', 'skill_read']), BUILTIN_TOOL_DEFINITIONS,
    { skills_list: true, skill_read: true }, null, 'shared')
  const before = [...resolved.allowedIds].sort()
  const catalogue = createRunToolCatalog({ builtins: BUILTIN_TOOL_DEFINITIONS.filter(tool =>
    resolved.allowedIds.has(tool.id)), mcpToolset: { entries: [] } as never,
    executorDescriptors: [], capabilityIds: new Set(['knowledge']) })
  const initialMessages = buildModelPrompt([], context, request, null, { hasPlatformSkills: true })
  const calls: Array<{ name: string; args: Record<string, unknown>; success: boolean; output: string }> = []
  const inferenceInputs: ProviderMessage[][] = []
  let step = 0
  const result = await runAgenticLoop({
    budget: budget({ maxIterations: 20, maxToolCalls: 20 }), callbacks: noopCallbacks(), initialMessages,
    tools: catalogue.snapshot().descriptors, getToolSnapshot: () => catalogue.snapshot(),
    executeTool: async (name, args) => {
      if (name === 'tool_catalog') {
        const output = catalogue.execute(args)
        calls.push({ name, args, success: output.success, output: output.output })
        return { inputSummary: 'SCRIPTED catalogue call', ...output }
      }
      assert.ok(resolved.allowedIds.has(name), `no skill may grant ${name}`)
      const output = await dispatchPlatformSkillTool(name, args, { prisma: fixture.prisma,
        agentId: context.agent.id, consumedSources: context.consumedSources,
        admittedSkillIds: context.admittedSkillIds, admittedSkillReleases: context.admittedSkillReleases }, 'SCRIPTED')
      assert.ok(output, `unexpected SCRIPTED operation ${name}`)
      calls.push({ name, args, success: output.success, output: output.output })
      return output
    },
    runInference: async messages => {
      await fixture.authorize(context)
      inferenceInputs.push(structuredClone(messages))
      assert.ok(step < steps.length, 'SCRIPTED decisions must terminate within their frozen trace')
      const decision = steps[step++]!(messages)
      return typeof decision === 'string'
        ? { ...finalAnswerInference(decision), model: 'SCRIPTED-platform-skills' }
        : { ...finalAnswerInference(''), model: 'SCRIPTED-platform-skills', toolCalls: [{
          toolCallId: `scripted-skill-${step}`, toolName: decision.name, arguments: decision.args,
        }] }
    },
  })
  assert.equal(step, steps.length)
  assert.deepEqual([...resolved.allowedIds].sort(), before, 'loading a guide cannot widen the tool policy')
  assert.equal(result.cancelled, false)
  assert.equal(result.exhaustedBudget, null)
  return { result, calls, initialMessages, inferenceInputs }
}

export const matchedScriptedSteps = (fixture: SkillBehaviorFixture,
  condition: SkillCondition): ScriptedStep[] => {
  // The root arrives preloaded with its page list; the linked page is read on demand by its listed path.
  if (condition === 'always') return [messages => {
    const content = messages.map(message => message.content).join('\n')
    assert.ok(content.includes(ROOT_BODY) || content.includes(JSON.stringify(ROOT_BODY).slice(1, -1)))
    assert.ok(!content.includes(JSON.stringify(REFERENCE_BODY).slice(1, -1)), 'a linked page is never preloaded')
    assert.ok(content.includes('"pages":["references/responders.md"]'))
    assert.match(content, /Its other pages are listed under `pages`/)
    return loadReaders()
  }, () => call('skill_read', { skillId: fixture.relevant.id, path: 'references/responders.md' }), messages => {
    const reference = skillRead(lastTool(messages))
    assert.equal(reference.body, REFERENCE_BODY)
    assert.equal(reference.receipt.releaseId, fixture.relevant.releaseId)
    return APPLIED_ANSWER
  }]
  if (condition === 'no-relevant') return [loadReaders, () => call('skills_list'), messages => {
    const page = JSON.parse(lastTool(messages)) as CataloguePage
    assert.deepEqual(page.data.map(row => row.id), [fixture.unrelated.id])
    return 'SCRIPTED: The available garden guide does not answer mailbox setup. '
      + 'I need current product evidence before giving exact setup instructions. No configuration changed.'
  }]
  if (condition === 'excluded') return [loadReaders, () => call('skills_list'), messages => {
    assert.deepEqual((JSON.parse(lastTool(messages)) as CataloguePage).data, [])
    return call('skill_read', { skillId: fixture.relevant.id })
  }, () => 'SCRIPTED: This guide is unavailable to this run. No configuration changed.']
  let root: ReturnType<typeof skillRead>['receipt']
  return [loadReaders,
    () => call('skills_list', { query: 'mailboox triyage' }), messages => {
      const page = JSON.parse(lastTool(messages)) as CataloguePage
      assert.deepEqual(page.data, [])
      assert.equal(page.meta.discovery.query, 'mailboox triyage')
      assert.deepEqual(page.meta.discovery.recovery, { query: null, cursor: null })
      return call('skills_list')
    }, messages => {
      const page = JSON.parse(lastTool(messages)) as CataloguePage
      assert.deepEqual(page.data.map(row => row.id), [fixture.relevant.id])
      assert.equal(page.data[0]!.releaseId, fixture.relevant.releaseId)
      return call('skill_read', { skillId: fixture.relevant.id, limit: 100 })
    }, messages => {
      const first = skillRead(lastTool(messages)); root = first.receipt
      assert.equal(first.body, ROOT_BODY.slice(0, 100))
      assert.equal(root.nextOffset, 100)
      return call('skill_read', { skillId: fixture.relevant.id, releaseId: root.releaseId,
        versionId: root.versionId, offset: root.nextOffset, limit: 1000 })
    }, messages => {
      const next = skillRead(lastTool(messages))
      assert.equal(next.body, ROOT_BODY.slice(100))
      assert.equal(next.receipt.versionId, root.versionId)
      assert.equal(next.receipt.nextOffset, null)
      return call('skill_read', { skillId: fixture.relevant.id, releaseId: root.releaseId,
        path: 'references/responders.md' })
    }, messages => {
      const reference = skillRead(lastTool(messages))
      assert.equal(reference.body, REFERENCE_BODY)
      assert.equal(reference.receipt.releaseId, root.releaseId)
      assert.notEqual(reference.receipt.versionId, root.versionId)
      return APPLIED_ANSWER
    }]
}
