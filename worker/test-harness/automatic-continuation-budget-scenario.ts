import { parseScenario, type MockScenario } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'

/** Report scripted usage on an actual tool call so the next normal admission
 * stops the run at its token backstop. The worker writes the checkpoint. */
export function prepareAutomaticBudgetScenario(base: MockScenario, backstop: number, controlSpaceId: string) {
  const load = { toolCalls: [{ toolCallId: 'auto-control-load', toolName: 'tool_catalog',
    arguments: { action: 'load', operationIds: ['kb_list'] } }] }
  const probe = { toolCalls: [{ toolCallId: 'auto-control-list', toolName: 'kb_list',
    arguments: { spaceId: controlSpaceId } }], usage: { inputTokens: backstop, outputTokens: 20 } }
  return (messages: readonly ProviderMessage[]) => {
    const answered = new Set(messages.filter(message => message.role === 'tool').map(message => message.toolCallId))
    const next = !answered.has('auto-control-load') ? load : !answered.has('auto-control-list') ? probe
      : { text: 'Synthetic prerequisite read complete.' }
    const prior = messages.filter(message => message.role === 'assistant').map(() => ({ text: 'Synthetic prior turn.' }))
    return parseScenario({ ...base, turns: [...prior, next] })
  }
}
