import type { Expectation } from './cases.js'

export type Call = { name: string; arguments: Record<string, unknown> }

/**
 * The model's structured call against what the case expects. This grades an
 * evaluation's output by its tool name and arguments; nothing here reads the
 * person's words.
 */
export const verdict = (expect: Expectation, call: Call | null): boolean => {
  if (expect.kind === 'no_move') return call?.name !== 'agent_conversation_move'
  if (!call) return false
  if (expect.kind === 'move') {
    return call.name === 'agent_conversation_move'
      && (expect.to === 'new' ? call.arguments['to'] === 'new' : call.arguments['to'] !== 'new')
  }
  const conversation = call.arguments['conversation']
  return call.name === 'schedule_task'
    && (expect.conversation === 'here' ? conversation === 'here' : conversation === undefined || conversation === 'own')
}
