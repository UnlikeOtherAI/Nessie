import type { Catalog, SessionInput } from '../src/index'

type Row = SessionInput['items'][number]
const at = (minute: number, second = 0): string => new Date(Date.UTC(2026, 11, 28, 9, minute, second)).toISOString()

/** A made-up session: one finished turn on Codex, a compaction, a handoff, and a turn on Claude still at work. */
export const exampleSession = (): SessionInput => {
  let position = 0
  const row = (run: string, minute: number, type: string, item: Record<string, unknown> = {}): Row => {
    position += 1
    const id = `item-${position}`
    return {
      position, visibility: 'local', sourceThreadId: 'thread-1', sourceItemId: id,
      item: {
        id, threadId: 'thread-1', runId: run, nodeId: `node-${run}`, providerThreadId: 'provider-1',
        providerTurnId: `turn-${run}`, nativeItemRef: null, parentItemId: null, ordinal: position, status: 'completed',
        title: null, startedAt: at(minute), completedAt: at(minute, 5), updatedAt: at(minute, 5), type, ...item,
      },
    }
  }
  const says = (text: string, extra: Record<string, unknown> = {}) => ({
    messageId: `message-${position + 1}`, text, streaming: false, phase: 'commentary', ...extra,
  })
  return {
    items: [
      row('run-1', 1, 'user_message', {
        ...says('Fix the login page'), createdBy: 'user', creationSource: 'web', inputIntent: 'turn_start',
        attachments: [],
      }),
      row('run-1', 2, 'assistant_message', says('I will read the page first.')),
      row('run-1', 3, 'command_execution', { input: 'cat login.ts', output: 'export {}', exitCode: 0 }),
      row('run-1', 4, 'command_execution', { input: 'npm test', output: 'one failed', exitCode: 1, status: 'failed' }),
      row('run-1', 5, 'subagent', {
        subagentId: 'agent-1', origin: 'app_owned', driver: 'claudeAgent', providerInstanceId: 'claudeAgent',
        childThreadId: 'thread-2', prompt: 'Review the page', title: 'Review the page', progress: null, result: null,
      }),
      row('run-1', 9, 'assistant_message', says('The login page **works** again.', { phase: 'final_answer' })),
      row('run-2', 10, 'compaction', { driver: 'codex', beforeTokenCount: 237_000, afterTokenCount: 47_000 }),
      row('run-2', 11, 'handoff', {
        contextHandoffId: 'handoff-1', fromProviderThreadIds: ['provider-1'], toProviderThreadId: 'provider-2',
        fromProviderInstanceIds: ['codex'], toProviderInstanceId: 'claude-work',
        fromModelSelections: [{ instanceId: 'codex', model: 'gpt-6.3-astra' }], toModel: 'claude-opus-5-6',
        strategy: 'full_thread_summary',
      }),
      row('run-2', 12, 'user_message', {
        ...says('Now the sign-up page'), createdBy: 'user', creationSource: 'web', inputIntent: 'turn_start',
        attachments: [{ id: 'file-1', name: 'before.png', type: 'image', mimeType: 'image/png', sizeBytes: 10 }],
      }),
      row('run-2', 13, 'assistant_message', says('Starting on it.')),
    ],
    runs: [
      {
        id: 'run-1', ordinal: 1, status: 'completed', requestedAt: at(1), startedAt: at(1), completedAt: at(9, 5),
        modelSelection: { instanceId: 'codex', model: 'gpt-6.3-astra' },
      },
      {
        id: 'run-2', ordinal: 2, status: 'running', requestedAt: at(12), startedAt: at(12), completedAt: null,
        modelSelection: { instanceId: 'claude-work', model: 'claude-opus-5-6' },
      },
    ],
    catalog: exampleCatalog(),
  }
}

/** The same ordered work appears in the installed app and in the feed tests. */
export const linkedWork = (after: readonly Row[], otherEnvironment: string): Row[] => {
  const last = after.at(-1)!
  const rows: Row[] = []
  const add = (type: string, values: Record<string, unknown>) => {
    const position = after.length + rows.length + 1
    const id = 'linked-' + position
    const { threadId, runId, nodeId, providerThreadId, providerTurnId } = last.item
    rows.push({
      position, sourceItemId: id, sourceThreadId: last.sourceThreadId, visibility: 'local',
      item: {
        id, type, threadId, runId, nodeId, providerThreadId, providerTurnId, ordinal: position, title: null,
        status: 'completed', startedAt: at(13, rows.length), completedAt: at(13, rows.length + 1),
        updatedAt: at(13, rows.length + 1), nativeItemRef: null, parentItemId: null, ...values,
      },
    })
  }
  const proof = `https://app.t3.codes/threads/${otherEnvironment}/proof-review`
  add('reasoning', { text: 'Checking the order of discount and tax in the cart.' })
  add('reasoning', { text: 'The printed receipt should match the total shown at checkout.' })
  add('dynamic_tool', {
    toolName: 't3_thread_read', input: { args: { threadId: 'proof-review' } },
    output: { thread: { threadId: 'proof-review', title: 'Review the print proof', link: `[Print proof](${proof})` } },
  })
  add('notification', {
    source: { kind: 'subagent', childThreadId: 'basket' }, outcome: 'completed',
    summary: 'The cart review is ready. Both the printed receipt and the checkout show the discounted total.',
  })
  add('subagent', {
    subagentId: 'receipt', origin: 'app_owned', driver: 'codex', providerInstanceId: 'codex',
    title: 'Review the print proof', prompt: 'Compare the printed receipt with the checkout total.',
    childThreadId: null,
    remoteChild: { environmentId: otherEnvironment, threadId: 'proof-review', label: 'Studio Mac' },
    status: 'running', completedAt: null, progress: 'Checking the receipt.', result: null,
  })
  add('assistant_message', {
    messageId: 'linked-message', phase: 'commentary', streaming: false,
    text: `The [cart review](t3-thread://v1/basket) is ready. I’m checking the [print proof](${proof}) now.`,
  })
  return rows
}

const effort = [{
  id: 'effort', label: 'Reasoning', type: 'select', currentValue: 'high',
  options: [{ id: 'high', label: 'High', isDefault: true }, { id: 'xhigh', label: 'Extra High' }],
}]
const provider = (instanceId: string, driver: string, displayName: string, models: object[], accentColor?: string) => ({
  instanceId, driver, displayName, ...(accentColor ? { accentColor } : {}),
  enabled: true, installed: true, auth: { status: 'authenticated' }, models,
})
const model = (slug: string, name: string, shortName: string, extra: object = {}) => ({
  slug, name, shortName, isCustom: false, capabilities: { optionDescriptors: effort }, ...extra,
})

/** Two Claude accounts, so each carries initials, and one Codex. Opus is a favourite of the work account. */
export const exampleCatalog = (): Catalog => ({
  providers: [
    provider('codex', 'codex', 'Codex', [model('gpt-6.3-astra', 'GPT-6.3 Astra', '6.3 Astra', { isDefault: true })]),
    provider('claudeAgent', 'claudeAgent', 'Claude', [model('claude-opus-5-6', 'Claude Opus 5.6', 'Opus 5.6')]),
    provider('claude-work', 'claudeAgent', 'Claude Work', [
      model('claude-opus-5-6', 'Claude Opus 5.6', 'Opus 5.6', { isDefault: true }),
      model('claude-sonnet-5-6', 'Claude Sonnet 5.6', 'Sonnet 5.6'),
    ], '#7c3aed'),
  ] as Catalog['providers'],
  settings: {
    favorites: [{ provider: 'claude-work', model: 'claude-opus-5-6' }], providerModelPreferences: {},
    providerInstances: {}, projectSettingsOverrides: {},
  },
})
