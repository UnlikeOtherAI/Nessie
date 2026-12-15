import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'

export const choice = {
  macro: 'choice.v1', title: 'Choose a workshop room', options: ['Alder', 'Rowan'], submit: 'Choose',
  message: 'Alder has a hearing loop. Rowan has a whiteboard on every wall.',
}
export const form = {
  schemaVersion: 1, title: 'Workshop equipment',
  blocks: [
    { type: 'input', key: 'projector', input: 'checkbox', label: 'Bring a projector' },
    { type: 'input', key: 'socket', input: 'text', label: 'Socket location', required: true,
      showWhen: { field: 'projector', equals: true } },
  ],
  actions: [{ key: 'save', label: 'Save', style: 'primary', submits: true }],
}

const tool = (name, args, id) => ({
  toolCalls: [{ toolName: name, arguments: args, toolCallId: id }],
})
const discover = (name, phase) => [
  tool('tool_catalog', { action: 'search', query: name }, phase + '-find'),
  tool('tool_catalog', { action: 'load', operationIds: [name] }, phase + '-load'),
]
export const postCard = (card, phase) => [
  ...discover('card_post', phase),
  tool('card_post', { card, respondents: 'requester', wait: true }, phase + '-post'),
]
export const recall = (messages) => {
  // The fixture can only request the reference exposed in the worker's actual
  // transcript. In particular, the driver never passes it a database ID.
  const note = messages.find(m => m.role === 'assistant' && m.content?.includes(choice.title)
    && m.content.includes('message_history cardRef='))
  const ref = /message_history cardRef=([\da-f-]{36})/i.exec(note?.content ?? '')?.[1]
  if (!ref) throw new Error('Recall did not receive the settled choice reference')
  return [
    ...discover('message_history', 'recall'),
    tool('message_history', { cardRef: ref }, 'recall-read'),
    { text: recallReply },
  ]
}
export const recallReply = 'You picked Alder. It has a hearing loop.'

// A continuation starts with a real checkpoint and may already carry several
// assistant turns. Only the first main request sets the phase's offset.
export async function startCardModel() {
  const base = parseScenario({ name: 'card-utilities', turns: [{ text: '{}' }], utility: { text: '{}' } })
  let phase
  const model = await createMockLlmServer({
    scenario: base,
    mainScenarioResolver({ isMain, messages }) {
      if (!isMain || !phase) return undefined
      phase.requests.push(messages)
      if (!phase.scenario) {
        const offset = messages.filter(message => message.role === 'assistant').length
        phase.scenario = parseScenario({ name: phase.name,
          turns: [...Array(offset).fill({ text: '' }), ...phase.turns(messages)] })
      }
      return phase.scenario
    },
  })
  return { ...model, begin(name, turns) {
    phase = { name, turns, requests: [] }
    return phase.requests
  } }
}
