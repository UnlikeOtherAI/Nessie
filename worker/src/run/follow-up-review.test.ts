import assert from 'node:assert/strict'
import test from 'node:test'
import { admitContextBlock, createContextManifest } from '@deep/agent'
import { mapMessagesToResponses } from '@nessie/runtime/responses-input'
import { projectProviderView, withContextOrigins } from './execute/context-message-origin.js'
import type { InferenceResult, InvocationRecord, ProviderMessage } from '@nessie/runtime'
import { runAgenticLoop } from './agentic-loop.js'
import { coverProviderInputComponent } from './execute/provenanced-provider-input.js'
import { CompletionReviewFormatError, reviewFollowUp } from './follow-up-review.js'
import { classifyError } from './error-classification.js'
import type { LoopResumeState } from './loop-resume.js'

const response = (outputText: string, toolCalls: InferenceResult['toolCalls'] = []): InferenceResult => ({
  outputText, toolCalls, invocations: [], model: 'test', provider: 'openai', requestId: 'test', finishReason: 'stop',
})
const base = () => ({
  budget: {
    maxIterations: 100, maxToolCalls: 100, maxWallclockMs: 100_000,
    maxTokens: 100_000, maxCostCents: 100_000, toolIdleLimitMs: 1_000,
  },
  callbacks: {
    onIterationStart: async () => {}, onTextDelta: async () => {}, onBudgetExhausted: async () => {},
    onToolCallStart: async () => {}, onToolCallEnd: async () => {},
  },
  initialMessages: [{ role: 'user' as const, content: 'Read the disk size once, then stop.' }],
  tools: [],
  executeTool: async () => ({ success: true, inputSummary: 'disk', output: '1 TB' }),
})

for (const promise of ['I will check.', 'Mrknu na to.', 'voy a mirarlo', 'lemme chek']) {
  test(`a structured follow-up completes one command without repeating it: ${promise}`, async () => {
    let turn = 0
    let calls = 0
    let checks = 0
    const snapshots: LoopResumeState[] = []
    const input = base()
    const result = await runAgenticLoop({
      ...input,
      callbacks: { ...input.callbacks, onCheckpoint: async (state) => { snapshots.push(structuredClone(state)) } },
      runInference: async () => {
        turn += 1
        if (turn === 1) return response(promise)
        if (turn === 2) return response('', [{ toolName: 'disk', toolCallId: 'disk-1', arguments: {} }])
        return response('Disk: 1 TB.')
      },
      reviewCompletion: async () => ({
        needsFollowUp: checks++ === 0, reason: 'Use the disk result to finish.', invocations: [],
      }),
      executeTool: async () => {
        calls += 1
        return { success: true, inputSummary: 'disk', output: '1 TB' }
      },
    })
    assert.equal(result.finalText, 'Disk: 1 TB.')
    assert.equal(calls, 1)
    assert.equal(result.toolCallsUsed, 1)
    assert.equal(checks, 2)
    assert.ok(snapshots.some((state) => state.followUpAttempts === 1))
  })
}

test('an explicit blocker ends without trying unavailable tools', async () => {
  const result = await runAgenticLoop({
    ...base(), runInference: async () => response('Approve machine access to continue.'),
    reviewCompletion: async () => ({ needsFollowUp: false, reason: 'The person must approve.', invocations: [] }),
    executeTool: async () => { throw new Error('must not run') },
  })
  assert.equal(result.iterations, 1)
  assert.equal(result.toolCallsUsed, 0)
})

test('empty-response recovery keeps tools and reviews a premature recovered answer', async () => {
  let turn = 0
  let calls = 0
  let reviews = 0
  const noTools: boolean[] = []
  const result = await runAgenticLoop({
    ...base(),
    tools: [{ toolName: 'disk', description: 'Read disk size', inputSchema: {} }],
    runInference: async (_messages, _captured, options) => {
      noTools.push(options?.noTools === true)
      turn += 1
      if (turn === 1) return response('')
      if (turn === 2) return response('I will check the disk.')
      if (turn === 3) return response('', [{ toolName: 'disk', toolCallId: 'disk-1', arguments: {} }])
      return response('Disk: 1 TB.')
    },
    reviewCompletion: async () => ({
      needsFollowUp: reviews++ === 0, reason: 'Finish the authorized disk read.', invocations: [],
    }),
    executeTool: async () => {
      calls += 1
      return { success: true, inputSummary: 'disk', output: '1 TB' }
    },
  })
  assert.equal(result.finalText, 'Disk: 1 TB.')
  assert.equal(calls, 1)
  assert.equal(reviews, 2)
  assert.deepEqual(noTools, [false, false, false, false])
})

test('completion continues beyond two corrections, including after crash resume', async () => {
  const checkpoints: LoopResumeState[] = []
  const input = base()
  const run = async (resume?: LoopResumeState) => {
    let corrections = resume?.followUpAttempts ?? 0
    let calls = 0
    const result = await runAgenticLoop({
      ...input, ...(resume ? { resume } : {}),
      callbacks: { ...input.callbacks, onCheckpoint: async (state) => { checkpoints.push(structuredClone(state)) } },
      runInference: async () => {
        if (corrections < 4) return response('I will do it.')
        if (calls === 0) return response('', [{ toolName: 'disk', toolCallId: 'disk-1', arguments: {} }])
        return response('Disk: 1 TB.')
      },
      reviewCompletion: async () => {
        const needsFollowUp = calls === 0
        if (needsFollowUp) corrections += 1
        return { needsFollowUp, reason: needsFollowUp ? 'No action yet.' : 'The disk was read.', invocations: [] }
      },
      executeTool: async () => {
        calls += 1
        return { success: true, inputSummary: 'disk', output: '1 TB' }
      },
    })
    assert.equal(calls, 1)
    assert.equal(result.toolCallsUsed, 1)
    assert.equal(result.finalText, 'Disk: 1 TB.')
    assert.equal(result.incompleteReason, null)
    return result
  }
  const first = await run()
  assert.equal(first.iterations, 6)
  const checkpoint = checkpoints.find((state) => state.followUpAttempts === 2)
  assert.ok(checkpoint)
  const resumed = await run(checkpoint)
  assert.equal(resumed.iterations, 6)
  assert.ok(checkpoints.some((state) => state.followUpAttempts === 4))
})

test('review cancellation wins over a decision to finish', async () => {
  let cancelled = false
  const result = await runAgenticLoop({
    ...base(), checkCancelled: async () => cancelled,
    runInference: async () => response('Done.'),
    reviewCompletion: async () => {
      cancelled = true
      return { needsFollowUp: false, reason: 'Done.', invocations: [] }
    },
  })
  assert.equal(result.cancelled, true)
})

test('approval suspension never asks the completion reviewer to bypass it', async () => {
  const result = await runAgenticLoop({
    ...base(),
    runInference: async () => response('', [{ toolName: 'disk', toolCallId: 'disk-1', arguments: {} }]),
    executeTool: async () => ({
      success: false, inputSummary: 'disk', output: 'Approve access',
      pendingApproval: { approvalId: 'approval', notice: { version: 1, key: 'approval_tool', partial: false, toolName: 'disk' }, toolName: 'disk' },
    }),
    reviewCompletion: async () => { throw new Error('must not review a suspended run') },
  })
  assert.equal(result.pendingApproval?.approvalId, 'approval')
})

test('review spend beyond the target does not prevent completion follow-ups', async () => {
  let reviews = 0
  const result = await runAgenticLoop({
    ...base(), runInference: async () => response(reviews < 4 ? 'I will check.' : 'Disk: 1 TB.'),
    reviewCompletion: async () => ({
      needsFollowUp: reviews++ < 4, reason: 'Completion decision.',
      invocations: [{
        invocationId: 'review', requestId: 'review', provider: 'openai', model: 'test',
        operationType: 'chat', latencyMs: 0, usage: { totalTokens: 100_000 },
      }],
    }),
  })
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.iterations, 5)
  // The fifth answer follows four reviews without tool work. It incurs no fifth review charge.
  assert.equal(reviews, 4)
  assert.equal(result.totalTokensUsed, 400_000)
  assert.equal(result.finalText, 'Disk: 1 TB.')
})

test('the completion decision must be an actual boolean and a reason', async () => {
  const sink: InvocationRecord[] = []
  const messages = [{ role: 'user' as const, content: 'Read the disk once.' }]
  for (const output of ['User Safety: safe', 'Done', '{"needsFollowUp":"false","reason":"done"}', '{}']) {
    await assert.rejects(reviewFollowUp(async () => response(output), messages, 'I will check.', sink),
      CompletionReviewFormatError)
  }
  const decision = await reviewFollowUp(
    async () => response('{"needsFollowUp":true,"reason":"The requested read was not performed."}'),
    messages, 'I will check.', sink,
  )
  assert.equal(decision.needsFollowUp, true)
  const error = new CompletionReviewFormatError('private conversation excerpt')
  assert.equal(error.output, 'private conversation excerpt')
  assert.ok(!JSON.stringify(error).includes('private conversation excerpt'), 'error telemetry cannot copy review evidence')
})

for (const invalid of ['User Safety: safe', '```json\n{"needsFollowUp":false,"reason":"done"}\n```',
  '{"needsFollowUp":false,"reason":"done","extra":true}', '']) {
  test(`one strict protocol repair, with both calls metered: ${invalid || 'empty'}`, async () => {
    const sink: InvocationRecord[] = []
    let reviews = 0
    const result = await runAgenticLoop({
      ...base(), invocationSink: sink, runInference: async () => response('Disk: 1 TB.'),
      reviewCompletion: (messages, answer, options) => reviewFollowUp(async (prompts, _tools, utilityOptions) => {
        reviews += 1
        if (reviews === 2) {
          assert.ok(prompts.at(-1)?.content?.includes(JSON.stringify({ previousOutput: invalid })))
        }
        const output = reviews === 1 ? invalid : '{"needsFollowUp":false,"reason":"Done."}'
        assert.ok(utilityOptions)
        assert.equal(utilityOptions?.utilityPurpose, 'follow_up_review')
        return { ...response(output),
          invocations: [{ invocationId: `review-${reviews}`, requestId: 'test', provider: 'openai',
            model: 'test', operationType: 'chat', latencyMs: 0, usage: { totalTokens: 10 },
            metadata: { utilityPurpose: utilityOptions.utilityPurpose,
              ...utilityOptions.invocationMetadata?.(output) } }] }
      }, messages, answer, sink, null, options),
    })
    assert.equal(result.finalText, 'Disk: 1 TB.')
    assert.equal(reviews, 2)
    assert.equal(result.totalTokensUsed, 20)
    assert.deepEqual(sink.map((call) => call.metadata?.completionReviewAttempt), [1, 2])
    assert.ok(sink[0]?.metadata?.completionReviewFormat)
    assert.equal(sink[1]?.metadata?.completionReviewFormat, undefined)
  })
}

test('two malformed reviews fail closed as a provider format error', async () => {
  let reviews = 0
  const sink: InvocationRecord[] = []
  await assert.rejects(runAgenticLoop({
    ...base(), invocationSink: sink, runInference: async () => response('I will check.'),
    reviewCompletion: (messages, answer, options) => reviewFollowUp(async () => {
      reviews += 1
      return response('not a decision')
    }, messages, answer, sink, null, options),
  }), (error: unknown) => error instanceof CompletionReviewFormatError && classifyError(error) === 'format')
  assert.equal(reviews, 2)
})

test('a repaired review can correct a false posting-tool refusal and finish the requested answer', async () => {
  let turns = 0
  let reviews = 0
  const sink: InvocationRecord[] = []
  const result = await runAgenticLoop({
    ...base(), invocationSink: sink,
    initialMessages: [{ role: 'user', content: 'tak ten vtip pošli sem, do hlavního chatu' }],
    runInference: async (messages) => {
      turns += 1
      if (turns === 1) return response('I cannot post without a sending tool.')
      assert.equal(messages.at(-1)?.role, 'user')
      assert.ok(!messages.some(message => message.role === 'system' && message.content.includes('Nessie delivers the answer automatically')))
      assert.match(messages.at(-1)?.content ?? '', /Nessie delivers the answer automatically/)
      return response('Proč kniha matematiky plakala? Měla příliš mnoho problémů.')
    },
    reviewCompletion: (messages, answer, options) => reviewFollowUp(async () => {
      reviews += 1
      return response(reviews === 1 ? 'User Safety: safe' : JSON.stringify({
        needsFollowUp: reviews === 2,
        reason: reviews === 2 ? 'Nessie delivers the answer automatically. Tell the requested joke.' : 'Joke delivered.',
      }))
    }, messages, answer, sink, null, options),
  })
  assert.equal(turns, 2)
  assert.equal(reviews, 3)
  assert.equal(result.finalText, 'Proč kniha matematiky plakala? Měla příliš mnoho problémů.')
})

for (const stop of ['cancel'] as const) {
  test(`${stop} takes precedence before a malformed review can be retried`, async () => {
    let reviews = 0
    let cancelled = false
    const sink: InvocationRecord[] = []
    const result = await runAgenticLoop({
      ...base(), invocationSink: sink, checkCancelled: async () => cancelled,
      runInference: async () => response('I will check.'),
      reviewCompletion: (messages, answer, options) => reviewFollowUp(async () => {
        reviews += 1
        cancelled = stop === 'cancel'
        return { ...response('invalid'), invocations: [{ invocationId: 'review', requestId: 'test',
          provider: 'openai', model: 'test', operationType: 'chat', latencyMs: 0,
          usage: { totalTokens: 1 } }] }
      }, messages, answer, sink, null, options),
    })
    assert.equal(reviews, 1)
    assert.equal(result.cancelled, true)
  })
}

/** The person's own turn, admitted as stored conversation. */
const asked = (content: string) => [coverProviderInputComponent({ role: 'user' as const, content }, 'conversation')]

for (const replyPlacement of ['channel', 'reply_thread'] as const) {
  test(`review evidence preserves email, tools and resumed work without adopting persona: ${replyPlacement}`, async () => {
    const messages: ProviderMessage[] = [
      coverProviderInputComponent({ role: 'system', content: 'You are Morning Joke. Tell jokes.' }, 'prompt_system'),
      coverProviderInputComponent({ role: 'system', content: 'Email: Please check the disk.' }, 'conversation'),
      coverProviderInputComponent({ role: 'system', content: 'Older unrelated recalled task' }, 'memory'),
      coverProviderInputComponent({ role: 'system', content: 'Disk read completed before restart' }, 'admitted_checkpoint'),
      coverProviderInputComponent({ role: 'user', content: 'Summarized completed work' }, 'compaction'),
      ...asked('tak to dokonči'),
      coverProviderInputComponent({ role: 'assistant', content: 'Checking the disk.' }, 'assistant_output'),
      coverProviderInputComponent({ role: 'tool', content: '1 TB', toolCallId: 'disk-1' }, 'tool_result'),
      coverProviderInputComponent({ role: 'user', content: 'Finish the authorized request.' }, 'loop_instruction'),
      { role: 'system', content: 'Uncovered persona' },
      { role: 'user', content: 'Uncovered conversation evidence' },
    ]
    let decisions = 0
    const result = await runAgenticLoop({
      ...base(), initialMessages: messages, runInference: async () => response('Disk: 1 TB.'),
      reviewCompletion: (transcript, answer, options) => reviewFollowUp(async (input) => {
        const evidence = JSON.parse(input[1]!.content!)
        assert.deepEqual(evidence.conversationBeforeRequest.map((turn: { content: string }) => turn.content), [
          'Email: Please check the disk.', 'Disk read completed before restart', 'Summarized completed work',
        ])
        assert.equal(evidence.latestRequest.content, 'tak to dokonči')
        assert.deepEqual(evidence.workThisTurn.map((turn: { content: string }) => turn.content), [
          'Checking the disk.', '1 TB', 'Uncovered conversation evidence',
        ])
        assert.equal(evidence.workThisTurn.find((turn: { content: string }) => turn.content === '1 TB').toolCallId, 'disk-1')
        assert.equal(evidence.delivery.destination, replyPlacement)
        assert.equal(evidence.delivery.toolRequired, false)
        assert.equal(evidence.proposedFinalAnswer, 'Disk: 1 TB.')
        return response('{"needsFollowUp":false,"reason":"Result present."}')
      }, transcript, answer, [], async ({ state }) => {
        assert.equal((state.delivery as { destination: string }).destination, replyPlacement)
        decisions += 1
        return { completion: { type: 'choice', choice: 'unfinished', probabilities: { unfinished: 0.99 } } }
      }, { ...options, replyPlacement }),
    })
    assert.equal(decisions, 1, 'the actual loop reaches Jev before the generative reviewer')
    assert.equal(result.finalText, 'Disk: 1 TB.')
  })
}

const jev = (choice: 'complete' | 'unfinished', probability: number) => {
  let asked = 0
  return {
    asked: () => asked,
    decide: async () => {
      asked += 1
      return { completion: { type: 'choice' as const, choice, probabilities: { [choice]: probability } } }
    },
  }
}

test('loop redaction preserves the person turn so Jev can actually judge completion', async () => {
  const gate = jev('complete', 0.99)
  const result = await runAgenticLoop({
    ...base(), initialMessages: asked('Kolik máme místa na disku?'),
    runInference: async () => response('Na disku zbývá 1 TB.'),
    reviewCompletion: (messages, answer, options) => reviewFollowUp(async () => {
      throw new Error('a confident Jev completion must not call the slower generative reviewer')
    }, messages, answer, [], gate.decide, options),
  })
  assert.equal(gate.asked(), 1)
  assert.equal(result.finalText, 'Na disku zbývá 1 TB.')
})

test('a sure "complete" from Jev ends the turn without the generative review', async () => {
  const sink: InvocationRecord[] = []
  const gate = jev('complete', 0.95)
  let reviewed = 0
  const decision = await reviewFollowUp(async () => {
    reviewed += 1
    return response('{"needsFollowUp":true,"reason":"unused"}')
  }, asked('Kolik máme místa na disku?'), 'Na disku zbývá 1 TB.', sink, gate.decide)

  assert.equal(decision.needsFollowUp, false)
  assert.equal(gate.asked(), 1)
  assert.equal(reviewed, 0)
  assert.deepEqual(sink, [])
})

for (const [choice, probability] of [['complete', 0.7], ['unfinished', 0.99]] as const) {
  test(`Jev ${choice} at ${probability} leaves the turn to the generative review`, async () => {
    const gate = jev(choice, probability)
    const decision = await reviewFollowUp(
      async () => response('{"needsFollowUp":true,"reason":"The disk was never read."}'),
      asked('Kolik máme místa na disku?'), 'Mrknu na to.', [], gate.decide,
    )
    assert.equal(gate.asked(), 1)
    assert.equal(decision.needsFollowUp, true)
    assert.equal(decision.reason, 'The disk was never read.')
  })
}

test('a tool\u2019s pictures are not the request, and with no request left the full review runs', async () => {
  const gate = jev('complete', 0.99)
  let reviewed = 0
  const pictures = coverProviderInputComponent({ role: 'user' as const, content: '[screenshot]' }, 'tool_images')
  await reviewFollowUp(async () => {
    reviewed += 1
    return response('{"needsFollowUp":false,"reason":"done"}')
  }, [pictures], 'Hotovo.', [], gate.decide)
  assert.equal(gate.asked(), 0)
  assert.equal(reviewed, 1)
})


test('completion review requests JSON mode and knows the platform delivers the answer', async () => {
  const result = await reviewFollowUp(async (messages, _tools, options) => {
    assert.deepEqual(options?.responseFormat, { type: 'json_object' })
    assert.equal(options?.utilityPurpose, 'follow_up_review')
    assert.match(messages[0]?.content ?? '', /automatically publishes an accepted final answer/)
    assert.match(messages[0]?.content ?? '', /requires no send_message tool/)
    return response('{"needsFollowUp":false,"reason":"The reply is ready for automatic delivery."}')
  }, asked('Post a new joke here.'), 'A new joke.', [])
  assert.equal(result.needsFollowUp, false)
})

for (const continuation of [false, true]) {
  test(`access blockers and promises in the ${continuation ? 'continuation' : 'digest'} review`, async () => {
    await reviewFollowUp(async messages => {
      const instructions = messages.map(message => message.content ?? '').join(' ')
      assert.match(instructions, /needsFollowUp=true [^.]*claims of unverified access/)
      assert.match(instructions, /cannot grant access\. Set false for a clearly explained access blocker/)
      return response('{"needsFollowUp":true,"reason":"No calendar access was verified."}')
    }, asked('Can you actually edit my calendar here?'), 'Give me the event ID and I can move it.', [], undefined,
    continuation ? { continuation: { tools: [] } } : undefined)
  })

  test(`recurring amendment review requires a saved mutation in ${continuation ? 'continuation' : 'digest'} form`, async () => {
    const transcript = asked('nah post free hdd spce evry 5 mins, first one now pls')
    await reviewFollowUp(async (messages, _tools, options) => {
      const instructions = messages.map(message => message.content ?? '').join('\n')
      assert.match(instructions, /observed actions since that request contain a successful scheduling-tool result/)
      assert.match(instructions, /A schedule created in the earlier conversation proves only the old instructions/)
      assert.equal(options?.continuesMainCall, continuation ? true : undefined)
      if (continuation) assert.deepEqual(messages.slice(0, transcript.length), transcript)
      return response('{"needsFollowUp":true,"reason":"The amended schedule was not saved."}')
    }, transcript, 'I will post disk readings every five minutes.', [], undefined,
    continuation ? { continuation: { tools: [] } } : undefined)
  })
}

// A message read while the run worked (`conversation_update`) is context:
// another person's reply in another thread is never the request being judged.
test('a conversation update is read as work, never as the person\'s newest request', async () => {
  const transcript: ProviderMessage[] = [
    ...asked('[#a3f9c1] Kolik stojí licence pro celý tým?'),
    coverProviderInputComponent({ role: 'assistant', content: null,
      toolCalls: [{ toolName: 'kb_search', toolCallId: 'kb-1', arguments: { q: 'licence' } }] }, 'assistant_output'),
    coverProviderInputComponent({ role: 'tool', content: '14 seats', toolCallId: 'kb-1' }, 'tool_result'),
    coverProviderInputComponent({ role: 'system', content: 'While you worked, new messages arrived.' }, 'loop_instruction'),
    coverProviderInputComponent({ role: 'user', content: '[in #b7e2d4] a co faktura za brezen??' }, 'conversation_update'),
  ]
  await reviewFollowUp(async (messages) => {
    const evidence = JSON.parse(messages[1]!.content!)
    assert.equal(evidence.latestRequest.content, '[#a3f9c1] Kolik stojí licence pro celý tým?')
    assert.ok(evidence.workThisTurn.some((turn: { content: string | null }) => turn.content?.includes('faktura')))
    return response('{"needsFollowUp":false,"reason":"Licence count answered."}')
  }, transcript, '14 seats for the whole team.', [])
})

test('a restored working view preserves the request and review evidence through Responses serialization', async () => {
  const scope = { principal: 'fixture', team: 'fixture', work: 'fixture' }
  const sources = [{ id: 'fixture', version: '1', hash: 'fixture' }]
  const source = [
    coverProviderInputComponent({ role: 'system', content: 'Agent configuration.' } as const, 'prompt_system'),
    coverProviderInputComponent({ role: 'user', content: 'March totals.' } as const, 'conversation'),
    coverProviderInputComponent({ role: 'user', content: 'A remembered preference.' } as const, 'memory'),
    coverProviderInputComponent({ role: 'user', content: 'April totals.' } as const, 'steering_message'),
    coverProviderInputComponent({ role: 'user', content: 'A room update.' } as const, 'conversation_update'),
  ]
  const blocks = source.map((message, index) => withContextOrigins(admitContextBlock({
    id: String(index), scope, sources, messages: [message],
    trust: index === 0 ? 'platform' : 'user', retention: index === 0 ? 'protected' : 'editable',
    kind: index === 0 ? 'instructions' : 'exchange',
  }), [message], index === 1 ? 0 : -1))
  const legacyMemory = admitContextBlock({ id: 'group:fixture:memory:previous', messages: [
    { role: 'user', content: 'An older remembered preference.' },
  ], scope, sources, trust: 'user', retention: 'editable', kind: 'exchange' })
  const manifest = createContextManifest({ scope, revision: 1, strategy: 'standard', policyRevision: '1',
    blocks: [legacyMemory, ...blocks] })
  const restored = projectProviderView(JSON.parse(JSON.stringify(manifest)))
  await reviewFollowUp(async (messages) => {
    const wire = mapMessagesToResponses(messages, { vision: false })
    assert.doesNotMatch(wire.instructions ?? '', /April totals|March totals|room update/)
    assert.equal(wire.input.length, 1)
    const item = wire.input[0]!
    assert.ok('role' in item && item.role === 'user')
    const evidence = JSON.parse(String(item.content[0]!.text))
    assert.equal(evidence.latestRequest.content, 'April totals.')
    assert.deepEqual(evidence.conversationBeforeRequest.map((m: ProviderMessage) => m.content), ['March totals.'])
    assert.deepEqual(evidence.workThisTurn.map((m: ProviderMessage) => m.content), ['A room update.'])
    return response('{"needsFollowUp":false,"reason":"April totals provided."}')
  }, restored, 'April totals provided.', [])
})
