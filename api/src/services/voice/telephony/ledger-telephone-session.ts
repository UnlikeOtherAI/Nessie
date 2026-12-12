/** Ledger's protocol 2 configuration frame and the bounds Ledger puts on it.
 * One Ledger session admits at most this many responses and prepays for them,
 * and lives at most this many seconds. Both limit one session, never the
 * telephone call: the bridge opens a successor session before either runs out.
 */
export const LEDGER_SESSION_MAX_RESPONSES = 32
export const LEDGER_SESSION_MAX_SECONDS = 900
const MAX_HISTORY_ITEMS = 100
const MAX_FRAME_CHARS = 262_144

export type TelephoneTool = { type: 'function'; name: string; description: string;
  parameters: Record<string, unknown> }
export type TelephoneHistoryItem =
  | { role: 'user' | 'assistant'; text: string }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string }
export type TelephoneSession = {
  sessionId: string; callId: string; model: string; voice: string; instructions: string
  history: TelephoneHistoryItem[]; tools: TelephoneTool[]
  maxOutputTokens: number; maxDurationSeconds: number; maxResponses: number
}

export const telephoneSessionFrame = (session: TelephoneSession) =>
  ({ ...session, protocolVersion: '2' as const, provider: 'openai' as const })

// Ledger transcribes no caller speech, so a successor cannot be told what was said to the agent.
const CONTINUATION = 'This telephone call is already in progress. The history holds what you said and what '
  + 'your tools returned, but not the caller\'s words. Do not greet or introduce yourself again. Carry on '
  + 'from the caller\'s latest words, and ask them if you need something they said earlier.'

/** The next paid session of the same call. Ledger never replays a call id, so
 * each segment carries its own while Nessie's attribution stays on the call.
 */
export const successorTelephoneSession = (input: {
  first: TelephoneSession; spoken: TelephoneHistoryItem[]; segment: number; maxDurationSeconds: number
  /** The goodbye session: told why the call ends, it gives one closing response. */
  farewell?: string
}): TelephoneSession => {
  const history = [...input.first.history, ...input.spoken].slice(-MAX_HISTORY_ITEMS)
  const next: TelephoneSession = { ...input.first, history,
    sessionId: `${input.first.sessionId}:${input.segment}`, callId: `${input.first.callId}:${input.segment}`,
    instructions: [input.first.instructions, CONTINUATION, input.farewell].filter(Boolean).join('\n'),
    maxDurationSeconds: input.maxDurationSeconds,
    maxResponses: input.farewell ? 1 : input.first.maxResponses }
  // The oldest turns go first; a tool result never stays without the call it answers.
  const orphaned = (item: TelephoneHistoryItem) => 'type' in item && item.type === 'function_call_output'
  while (history[0] && (orphaned(history[0])
    || JSON.stringify(telephoneSessionFrame(next)).length > MAX_FRAME_CHARS)) history.shift()
  return next
}
