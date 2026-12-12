/** Opt-in local-provider evaluation. Uses an isolated test database and synthetic disk data, never production tasks. */
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS, type InferenceResult, type ProviderMessage, type ToolSchemaDescriptor } from '@nessie/runtime'
import { runAgenticLoop } from '../src/run/agentic-loop.js'
import { AGENT_BEHAVIOR_INSTRUCTIONS, AGENT_REPLY_INSTRUCTIONS } from '../src/run/execute/agent-behavior-prompt.js'
import { coverProviderInputComponent } from '../src/run/execute/provenanced-provider-input.js'
import { reviewFollowUp } from '../src/run/follow-up-review.js'
import { runCancelScheduledTaskTool, runListScheduledTasksTool, runScheduleTaskTool } from '../src/run/schedule-tools.js'
import { operatorContext, seedProjectOperatorWorld } from '../test/db/project-operator-fixture.js'

const endpoint = process.env['CONVERSATION_ACTIONS_MODEL_URL'] ?? 'http://127.0.0.1:8080/v1'
assert.equal(new URL(endpoint).hostname, '127.0.0.1', 'this opt-in evaluation only contacts the local provider')
assert.ok(process.env['DATABASE_URL']?.includes('conversation_actions'), 'use a dedicated conversation_actions test database')
const models = await (await fetch(`${endpoint}/models`)).json() as { data: Array<{ id: string }> }
const model = models.data[0]?.id
assert.ok(model)
const scheduling = ['schedule_task', 'list_scheduled_tasks', 'cancel_scheduled_task']
const tools: ToolSchemaDescriptor[] = [
  ...BUILTIN_TOOL_DEFINITIONS.filter(tool => scheduling.includes(tool.id)).map(tool => ({
    toolName: tool.id, description: tool.description, inputSchema: tool.parameters,
  })),
  { toolName: 'read_disk_space', description: 'Read free disk space on every connected computer now.',
    inputSchema: { type: 'object', properties: {} } },
]

const infer = async (messages: ProviderMessage[], descriptors: ToolSchemaDescriptor[]): Promise<InferenceResult> => {
  const wire = messages.map(message => ({ role: message.role, content: message.content,
    ...(message.role === 'tool' ? { tool_call_id: message.toolCallId } : {}),
    ...(message.role === 'assistant' && message.toolCalls?.length ? {
      tool_calls: message.toolCalls.map(call => ({ id: call.toolCallId, type: 'function',
        function: { name: call.toolName, arguments: JSON.stringify(call.arguments) } })),
    } : {}),
  }))
  const response = await fetch(`${endpoint}/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(120_000),
    body: JSON.stringify({ model, messages: wire, temperature: 0, max_tokens: 4096,
      chat_template_kwargs: { enable_thinking: false },
      ...(descriptors.length ? { tools: descriptors.map(tool => ({ type: 'function', function: {
        name: tool.toolName, description: tool.description, parameters: tool.inputSchema,
      } })) } : { response_format: { type: 'json_object' } }),
    }),
  })
  assert.ok(response.ok, `local provider HTTP ${response.status}`)
  const body = await response.json() as { choices: Array<{ message: { content?: string;
    tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> } }> }
  const message = body.choices[0]!.message
  return { model, provider: 'openai-compatible', requestId: 'live-fixture', invocations: [],
    outputText: message.content ?? '', finishReason: 'stop',
    toolCalls: (message.tool_calls ?? []).map(call => ({ toolCallId: call.id, toolName: call.function.name,
      arguments: JSON.parse(call.function.arguments) as Record<string, unknown> })),
  }
}

const prisma = new PrismaClient()
try {
  for (const request of [
    'Actually post the amount of empty hdd space on all the connected machines, start the first post now',
    'Místo času posílej volné místo na discích všech připojených počítačů, první přehled teď prosím.',
    'nah post free hdd spce on all machines evry 5 mins, first one now pls',
  ]) {
    const scope = await seedProjectOperatorWorld(prisma)
    try {
      const context = await operatorContext(prisma, scope, scope.ownerId, { channelId: scope.dmId })
      await runScheduleTaskTool(context, { name: 'Post time every 5 min', instructions: 'Post the current UTC time here.',
        schedule: { kind: 'interval', every_minutes: 5 } })
      const before = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: scope.ctoId } })
      const calls: string[] = []
      const initialMessages: ProviderMessage[] = [
        coverProviderInputComponent({ role: 'system',
          content: [...AGENT_BEHAVIOR_INSTRUCTIONS, AGENT_REPLY_INSTRUCTIONS].join('\n') }, 'prompt_system'),
        coverProviderInputComponent({ role: 'user', content: 'Can you post time here every 5 mins?' }, 'conversation'),
        coverProviderInputComponent({ role: 'assistant',
          content: 'Done — every 5 minutes I will post the current UTC time here.' }, 'conversation'),
        coverProviderInputComponent({ role: 'user', content: request }, 'direct_prompt'),
      ]
      let missingAmendment
      for (const continuation of [false, true]) {
        missingAmendment = await reviewFollowUp(messages => infer(messages, []), [
          ...initialMessages,
          { role: 'assistant', content: '',
            toolCalls: [{ toolCallId: 'disk', toolName: 'read_disk_space', arguments: {} }] },
          { role: 'tool', toolCallId: 'disk', content: 'dictator: 99 GiB free; Maxis: 250 GiB free.' },
        ], 'Disk space: dictator 99 GiB free; Maxis 250 GiB free. I will post these readings every five minutes.',
        [], undefined, continuation ? { continuation: { tools: [] } } : undefined)
        assert.equal(missingAmendment.needsFollowUp, true,
          `the live reviewer must reject a one-off-only amendment (${continuation ? 'continuation' : 'digest'}): `
          + missingAmendment.reason)
      }
      const result = await runAgenticLoop({
        budget: { maxIterations: 20, maxToolCalls: 30, maxWallclockMs: 180_000,
          maxTokens: 100_000, maxCostCents: 100_000, toolIdleLimitMs: 20_000 },
        callbacks: { onIterationStart: async () => {}, onTextDelta: async () => {},
          onBudgetExhausted: async () => {}, onToolCallStart: async () => {}, onToolCallEnd: async () => {} },
        initialMessages,
        tools, runInference: messages => infer(messages, tools),
        reviewCompletion: (messages, output) => reviewFollowUp(
          (reviewMessages, descriptors) => infer(reviewMessages, descriptors), messages, output, [],
          undefined, { continuation: { tools } }),
        executeTool: async (name, args) => {
          calls.push(name)
          if (name === 'read_disk_space') return { success: true, inputSummary: 'fixture disks',
            output: 'dictator: 99 GiB free of 926 GiB; Maxis: 250 GiB free of 1 TiB.' }
          try {
            const result = name === 'schedule_task' ? await runScheduleTaskTool(context, args)
              : name === 'list_scheduled_tasks' ? await runListScheduledTasksTool(context, args)
                : name === 'cancel_scheduled_task' ? await runCancelScheduledTaskTool(context, args) : null
            assert.ok(result, `unknown tool ${name}`)
            return { success: true, inputSummary: result.inputSummary, output: result.outputPreview }
          } catch (error) {
            return { success: false, inputSummary: name, output: (error as Error).message }
          }
        },
      })
      const after = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: before.id } })
      assert.notDeepEqual(after.config, before.config, 'the model must save the amendment')
      assert.equal((after.config as { interval_minutes: number }).interval_minutes, 5)
      assert.equal(after.nextRunAt?.toISOString(), before.nextRunAt?.toISOString(), 'preserve cadence')
      assert.equal(await prisma.agentTrigger.count({ where: { agentId: scope.ctoId } }), 1, 'no duplicate schedule')
      assert.ok(calls.includes('read_disk_space'), 'also perform the immediate task')
      console.log(JSON.stringify({ model, request, rejectedMissingAmendment: missingAmendment!.needsFollowUp,
        calls, saved: after.config, answer: result.finalText }))
    } finally { await scope.cleanup() }
  }
} finally { await prisma.$disconnect() }
