import {
  buildCompactionPrompt,
  buildCompactedMessages,
  COMPACTION_NOTE_FENCE_TAG,
  COMPACTION_NOTE_MARKER,
  collectSourceUrls,
  compactContext,
  runContextCompaction as runSharedContextCompaction,
  selectCompactionSlice,
  type CompactionSlice,
} from '@deep/agent'
import type { ProviderMessage } from '@nessie/runtime'
import { estimateMessagesTokens, groupMessages } from './context-management.js'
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

/** Shared compaction uses Nessie's canonical call/result/image groups and prices. */
export const runContextCompaction = async (input: {
  generateNote: (prompt: string) => Promise<string | null>
  messages: ProviderMessage[]
  targetTokens: number
}): Promise<ProviderMessage[] | null> => {
  const messages = normalizeLegacyCompactionNotes(input.messages)
  return runSharedContextCompaction({ ...input, messages, group: groupMessages, estimate: estimateMessagesTokens })
}
