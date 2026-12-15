import {
  buildCompactionPrompt,
  buildCompactedMessages,
  COMPACTION_NOTE_FENCE_TAG,
  COMPACTION_NOTE_MARKER,
  collectSourceUrls,
  compactContext,
  finishCompaction,
  runContextCompaction as runSharedContextCompaction,
  selectCompactionSlice,
  type CompactionSlice,
} from '@deep/agent'
import type { ProviderMessage } from '@nessie/runtime'
import { captureWorkerRemoteFault } from '../instrument.js'
import { isInferenceAbortedError } from './inference-abort.js'
import { estimateMessagesTokens, estimateTokens, groupMessages } from './context-management.js'
import { deriveProviderInputComponent } from './execute/provenanced-provider-input.js'

export {
  buildCompactionPrompt,
  buildCompactedMessages,
  COMPACTION_NOTE_FENCE_TAG,
  COMPACTION_NOTE_MARKER,
  collectSourceUrls,
  compactContext,
  selectCompactionSlice,
}
export type { CompactionSlice }

export const normalizeLegacyCompactionNotes = (messages: ProviderMessage[]): ProviderMessage[] =>
  messages.map((message) => {
    if (!(message.role === 'system' && message.content.startsWith(COMPACTION_NOTE_MARKER))) {
      return message
    }
    const normalized = buildCompactedMessages(
        { elder: [], kept: [], previousNote: null, system: [], tail: [] },
        message.content.slice(COMPACTION_NOTE_MARKER.length).trim(),
      )[0]!
    return deriveProviderInputComponent(message, normalized, 'compaction')
  })

// What the note prompt costs beyond the transcript it renders, and what one
// rendered message costs: the shared prompt shows a tool result's first 2,000
// characters only.
const NOTE_PROMPT_OVERHEAD_TOKENS = 1_500
const RENDERED_TOOL_CHARS = 2_000
const renderedTokens = (group: ProviderMessage[]): number => group.reduce((sum, message) =>
  sum + estimateTokens(message.role === 'tool' ? message.content.slice(0, RENDERED_TOOL_CHARS)
    : message.content ?? '') + 8, 0)

/**
 * The newest elder groups whose rendered transcript fits the summarising
 * model's own input, newest first. A 1.05M-token run hands its note to a far
 * smaller utility model; what does not fit is not summarised, and stays
 * retained evidence that the work log lists.
 */
const elderWithin = (elder: ProviderMessage[], tokens: number): { kept: ProviderMessage[]; omitted: number } => {
  const groups = groupMessages(elder)
  let used = 0
  let cut = groups.length
  while (cut > 0 && used + renderedTokens(groups[cut - 1]!) <= tokens) {
    used += renderedTokens(groups[cut - 1]!)
    cut -= 1
  }
  return { kept: groups.slice(cut).flat(), omitted: cut }
}

/**
 * Shared compaction uses Nessie's canonical call/result/image groups and
 * prices. `noteInputTokens` bounds the note prompt to the summarising model's
 * window; the source URLs of every folded step are kept in the note either way.
 */
export const runContextCompaction = async (input: {
  generateNote: (prompt: string) => Promise<string | null>
  messages: ProviderMessage[]
  targetTokens: number
  noteInputTokens?: number
}): Promise<ProviderMessage[] | null> => {
  const messages = normalizeLegacyCompactionNotes(input.messages)
  const options = { group: groupMessages, estimate: estimateMessagesTokens }
  const generateNote = async (prompt: string): Promise<string | null> => {
    try {
      return await input.generateNote(prompt)
    } catch (error) {
      if (!isInferenceAbortedError(error)) captureWorkerRemoteFault(error, 'run_context', 'compaction_failed')
      throw error
    }
  }
  if (!input.noteInputTokens) return runSharedContextCompaction({ ...input, generateNote, messages, ...options })
  const slice = selectCompactionSlice(messages, input.targetTokens, options)
  if (!slice) return null
  const room = input.noteInputTokens - NOTE_PROMPT_OVERHEAD_TOKENS - estimateTokens(slice.previousNote ?? '')
  const elder = elderWithin(slice.elder, Math.max(0, room))
  let note: string | null
  try {
    note = await generateNote(buildCompactionPrompt({ elder: elder.kept, previousNote: slice.previousNote }))
  } catch {
    return null
  }
  if (!note?.trim()) return null
  return finishCompaction(slice, note.trim() + (elder.omitted ? `\n\n(${elder.omitted} older steps were too `
    + 'long for the summarising model and are not summarised here. Their results stay retained evidence; the '
    + 'work log lists them.)' : ''))
}
