import type { SearchResult } from '@nessie/memory'
import type { ProviderImage } from '@nessie/runtime'

// What a run reads of its conversation: the stored turns the prompt is built
// from, the citations a turn carries, and recalled memories. Split from
// `types.ts`, which holds the run's dependencies and context.

export type InvestigationCitation = import('@nessie/schemas').InvestigationReceipt & { url: string; label: string }

export type StoredConversationMessage = {
  investigationCitation?: InvestigationCitation
  /** Exact turn lineage admitted by the conversation adapter; never serialized to a provider. */
  contextSourceReceipts?: import('./context-state-store.js').ContextSourceReceipt[]
  content: string
  role: 'assistant' | 'system' | 'user'
  /** Typed persisted application notice; all other legacy assistant rows are
   * treated as historical assistant context without guessing their origin. */
  applicationNotice?: boolean
  /**
   * The stored message this turn is, when it was admitted. Never given to the
   * model; it lets the run name one admitted turn — the earlier message a
   * one-on-one reply goes back to — without reading it again. Absent on a
   * withheld turn, whose placeholder is not that message's text.
   */
  id?: string
  /**
   * One rendered line naming the files attached to this message, appended to
   * its text when the prompt is built. Kept beside `content` rather than inside
   * it so it never alters what the human actually wrote — the prompt builder's
   * "is the trigger message already the last turn?" check compares raw content.
   */
  attachmentNote?: string | null
  /**
   * The thread this turn belongs to and the day it was written,
   * `[#a3f9c1 2026-10-25]` or `[in #a3f9c1 2026-10-25]` (`threadLabelOf`),
   * opening its first line when the prompt is built. Beside
   * `content` for the same reason as `attachmentNote`. Absent on a withheld
   * turn, which keeps only its placeholder.
   */
  threadLabel?: string
  /**
   * One rendered line giving the live state of a card posted in this message —
   * its buttons, whether it is still open, and what was decided. Beside
   * `content` for the same reason as `attachmentNote`: the state changes after
   * the message is written, and the message itself must never be rewritten.
   */
  cardNote?: string | null
  /** Model-only replacement for a settled card's exact assistant text twin. */
  compactCardContent?: string
  /**
   * Attached images, inlined so a vision-capable model can look at them. Only
   * ever set on `user` turns; connectors whose model is text-only drop them and
   * fall back to `attachmentNote`. See `../message-attachments.ts`.
   */
  images?: ProviderImage[]
  /**
   * The agent that authored this message, when it was produced by an agent
   * (assistant-role turns). `null` for human (`user`) messages. Used by the
   * prompt builder to distinguish the acting agent's own turns from those of
   * other agents sharing the thread, so a model never attributes another
   * agent's reply to itself (buzz #2287).
   */
  authorAgentId?: string | null
  /** Live display name of `authorAgentId`, resolved per run (rename-safe). */
  authorAgentName?: string | null
}

export type RetrievedMemory = Pick<SearchResult, 'content' | 'recallId'>
