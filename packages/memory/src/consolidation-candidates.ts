import {
  MemoryConsolidationCandidateSchema,
  MemoryConsolidationExtractionSchema,
  type MemoryCardSlot,
  type MemoryKind,
} from '@nessie/schemas'

import type { ThoughtMemoryCategory } from './capture.js'
import { canonicalLearningMarkdown } from './learning-markdown.js'
import { filingForKind, kindForCategory } from './consolidation-filing.js'
import type { PrivateConversationSource } from './disclosure-sources.js'
import type { ObserveConsolidation } from './consolidation-progress.js'
import { isLearnedRole, validateLearningCandidate,
  type LearningCaptureEvidence, type LearningMetadata } from './learning-record.js'

export const MAX_CONSOLIDATION_CANDIDATES = 4
export const MAX_CONSOLIDATION_MESSAGE_CHARS = 2_000

export type ConsolidationExtractionMessage = {
  content: string
  id: string
  role: 'assistant' | 'user'
}

export type ConsolidationExtractionInput = {
  /**
   * Whether the one answer also classifies each candidate for the team —
   * asked only of a shared (team) agent's run. A private agent's memories all
   * stay with its owner, so there is nothing to decide and nothing is asked.
   */
  classify: boolean
  messages: ConsolidationExtractionMessage[]
  tools?: LearningCaptureEvidence['tools']
  existing?: LearningCaptureEvidence['existing']
}

export type ConsolidationCandidateExtractor = (
  input: ConsolidationExtractionInput,
) => Promise<unknown>

export type ExtractedConsolidationCandidate = {
  about: string | null
  agentDocument: 'instructions' | 'personality' | null
  cardSlot: MemoryCardSlot | null
  content: string
  importance: number
  kind: MemoryKind
  memoryCategory: ThoughtMemoryCategory
  privateConversationSources: PrivateConversationSource[]
  /**
   * Memories the conversation says this one replaces, any kind: ids the model
   * was shown as `existing`, and no other. Filing retires them
   * (`decideMemoryMerge`, `supersedeMemory`). Absent on a deterministic episode.
   */
  replaces?: string[]
  sourceMessageIds: string[]
  subject: 'agent' | 'other' | 'person' | null
  learning?: LearningMetadata
  /** The classifier's three answers; absent for a private agent's run. */
  classification: {
    generalised: string | null
    namesPrivate: boolean | undefined
    usableInFrontOfOthers: boolean | undefined
  } | null
}

type SourceMessage = {
  content: string
  id: string
  privateConversationSources?: PrivateConversationSource[]
  role: string
}

const collapseWhitespace = (value: string): string => value.replace(/\s+/gu, ' ').trim()

const truncateForInference = (value: string): string => {
  const collapsed = collapseWhitespace(value)
  return collapsed.length <= MAX_CONSOLIDATION_MESSAGE_CHARS
    ? collapsed
    : collapsed.slice(0, MAX_CONSOLIDATION_MESSAGE_CHARS)
}

const sourceKey = (source: PrivateConversationSource): string =>
  `${source.sourceChannelId}\u0000${source.sourceAuthorUserId ?? ''}`

const sourcesFor = (messages: SourceMessage[]): PrivateConversationSource[] => {
  const sources = new Map<string, PrivateConversationSource>()
  for (const message of messages) {
    for (const source of message.privateConversationSources ?? []) {
      sources.set(sourceKey(source), source)
    }
  }
  return [...sources.values()]
}

/**
 * Validate model-authored meaning while keeping scope and lineage deterministic.
 * The extractor sees only the bounded, disclosure-safe tail supplied here;
 * every cited id must resolve back to that exact input.
 */
export const extractConsolidationCandidates = async (
  input: {
    classify?: boolean
    extract: ConsolidationCandidateExtractor
    messages: SourceMessage[]
    evidence?: LearningCaptureEvidence
    observe?: ObserveConsolidation
  },
): Promise<ExtractedConsolidationCandidate[]> => {
  const classify = input.classify === true
  const eligible = input.messages.filter(
    (message): message is SourceMessage & { role: 'assistant' | 'user' } =>
      message.role === 'assistant' || message.role === 'user',
  )
  if (eligible.length === 0) {
    input.observe?.({ stage: 'extraction', code: 'no_source_messages' })
    return []
  }

  const extractionInput: ConsolidationExtractionInput = {
    classify,
    ...(input.evidence ? { tools: input.evidence.tools, existing: input.evidence.existing } : {}),
    messages: eligible.map((message) => ({
      content: truncateForInference(message.content),
      id: message.id,
      role: message.role,
    })),
  }
  input.observe?.({ stage: 'extraction', code: 'started' })
  const parsed = MemoryConsolidationExtractionSchema.parse(
    await input.extract(extractionInput),
  )
  input.observe?.({ stage: 'extraction', code: 'complete', candidateCount: parsed.candidates.length,
    procedureCount: parsed.candidates.filter(candidate => candidate.kind === 'procedure').length,
    knowledgeCount: parsed.candidates.filter(candidate => candidate.kind === 'knowledge').length,
    learnedCandidateCount: parsed.candidates.filter(candidate => isLearnedRole(candidate.kind)).length })
  input.observe?.({ stage: 'admission', code: 'checking' })
  const messagesById = new Map(eligible.map((message) => [message.id, message]))
  const inferenceSources = sourcesFor(eligible)

  const shown = new Set((input.evidence?.existing ?? []).map((item) => item.id))
  let procedures = 0
  return parsed.candidates.flatMap((extracted) => {
    const normalized = isLearnedRole(extracted.kind) ? {
      ...extracted, content: canonicalLearningMarkdown(extracted.content, extracted.kind),
      ...(extracted.generalised
        ? { generalised: canonicalLearningMarkdown(extracted.generalised, extracted.kind) } : {}),
    } : extracted
    // Serialization never enlarges the accepted 1,600-character envelope.
    const bounded = MemoryConsolidationCandidateSchema.safeParse(normalized)
    const candidate = bounded.success ? bounded.data : extracted
    for (const id of candidate.sourceMessageIds) {
      if (!messagesById.has(id)) {
        input.observe?.({ stage: 'source', code: 'citation_outside_input' })
        throw new Error(`Memory extraction cited unavailable source message ${id}`)
      }
    }
    const kind = candidate.kind ?? kindForCategory(candidate.memoryCategory ?? 'fact')
    const learning = validateLearningCandidate(candidate, input.evidence)
    const procedural = ['procedure', 'template', 'example'].includes(kind)
    if (procedural && (!learning || (kind === 'procedure' && procedures++ > 0))) {
      input.observe?.({ stage: 'admission', code: 'candidate_refused' })
      console.warn('[memory] Refused an incomplete or unsupported learned procedure', { kind })
      return []
    }
    return [{
      about: candidate.about ?? null,
      agentDocument: candidate.agentDocument ?? null,
      cardSlot: candidate.cardSlot ?? null,
      // A private agent's run is never classified, whatever the answer says.
      classification: classify
        ? {
          generalised: candidate.generalised
            ? (procedural ? candidate.generalised.trim() : collapseWhitespace(candidate.generalised)).normalize('NFC')
            : null,
          namesPrivate: candidate.namesPrivate,
          usableInFrontOfOthers: candidate.usableInFrontOfOthers,
        }
        : null,
      content: (procedural ? candidate.content.trim() : collapseWhitespace(candidate.content)).normalize('NFC'),
      ...(learning ? { learning } : {}),
      importance: candidate.importance,
      kind,
      memoryCategory: candidate.memoryCategory ?? filingForKind(kind).memoryCategory,
      // The model read the full tail. Citations aid traceability but cannot
      // narrow the authorization basis of a synthesis over that input.
      privateConversationSources: inferenceSources,
      replaces: [...new Set(candidate.supersedes ?? [])].filter((id) => shown.has(id)),
      sourceMessageIds: candidate.sourceMessageIds,
      subject: candidate.subject ?? null,
    }]
  })
}

/** NFKC keeps Unicode letters while folding canonically equivalent spellings. */
export const normalizeConsolidationCandidateKey = (content: string): string =>
  collapseWhitespace(content).normalize('NFKC').toLowerCase()
