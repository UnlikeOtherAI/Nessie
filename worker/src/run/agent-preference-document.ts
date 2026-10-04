import {
  createNativeKnowledgeProvider,
  knowledgeEmbeddingJobKey,
  readCanonicalAgentCore,
  writeCanonicalAgentCore,
} from '@nessie/knowledge'
import type { AgentPreferenceWrite } from '@nessie/memory'
import { KNOWLEDGE_EMBED_TOPIC, type MemoryConsolidationInferenceOrigin } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { enqueueQueueJob } from '../queue.js'
import { fileServiceFor } from './file-service.js'

/**
 * The heading learned working preferences live under in an agent's
 * `personality.md` or `AGENTS.md` (docs/plans/2026-10-02-memory-gating-and-learning.md
 * → "Preferences belong in the agent's own documents").
 */
export const LEARNED_PREFERENCES_HEADING = '## Learned preferences'

const keyOf = (value: string): string => value.normalize('NFKC').trim().toLowerCase()

const lineFor = (input: { about: string | null; text: string }): string =>
  input.about ? `- **${input.about.trim()}:** ${input.text.trim()}` : `- ${input.text.trim()}`

const lineKey = (line: string): string | null => {
  const match = /^- \*\*(.+?):\*\* /u.exec(line)
  return match?.[1] ? keyOf(match[1]) : null
}

/**
 * Merge one preference into a core document: under its learned-preferences
 * heading, replacing the line about the same thing, never appended without
 * end. The rest of the document is left exactly as it was.
 */
export const mergeLearnedPreference = (
  document: string,
  input: { about: string | null; text: string },
): string => {
  const line = lineFor(input)
  const lines = document.replace(/\s+$/u, '').split('\n')
  const headingIndex = lines.findIndex((entry) => entry.trim() === LEARNED_PREFERENCES_HEADING)
  if (headingIndex === -1) {
    return [...(document.trim() ? [...lines, ''] : []), LEARNED_PREFERENCES_HEADING, '', line, ''].join('\n')
  }
  let end = headingIndex + 1
  while (end < lines.length && !/^#{1,2} /u.test(lines[end] ?? '')) end += 1
  const section = lines.slice(headingIndex + 1, end)
  if (section.some((entry) => entry.trim() === line)) return document
  const key = input.about ? keyOf(input.about) : null
  const replaced = key ? section.findIndex((entry) => lineKey(entry) === key) : -1
  const kept = [...section]
  while (kept.length > 0 && !kept[kept.length - 1]?.trim()) kept.pop()
  const nextSection = replaced !== -1
    ? section.map((entry, index) => index === replaced ? line : entry)
    : [...(kept.length > 0 ? kept : ['']), line, '']
  return [...lines.slice(0, headingIndex + 1), ...nextSection, ...lines.slice(end)].join('\n').replace(/\n*$/u, '\n')
}

/**
 * The document writer a consolidation run hands its owner's working
 * preferences to: the agent's current core, the merged line, and a new version
 * through `writeCanonicalAgentCore`, which asks `assertAgentFieldAuthority` —
 * the same authority as the agent page's Save — before any bytes are staged,
 * and refuses a document over the core budget. A refusal is a throw, which
 * leaves the preference the person's own memory.
 */
export const createAgentPreferenceWriter = (deps: {
  origin: MemoryConsolidationInferenceOrigin
  prisma: PrismaClient
}): AgentPreferenceWrite => async (input) => {
  const files = fileServiceFor(deps.prisma)
  const core = await readCanonicalAgentCore(deps.prisma, files, {
    agentId: input.agentId,
    organizationId: input.organizationId,
  })
  // Before its core is migrated an agent's text still lives on its row; the
  // writer migrates it first, so the merge starts from that text, not nothing.
  const legacy = core ? null : await deps.prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId },
    select: { speakingStyle: true, systemPrompt: true },
  })
  const current = input.document === 'personality'
    ? core?.speakingStyle ?? legacy?.speakingStyle ?? ''
    : core?.systemPrompt ?? legacy?.systemPrompt ?? ''
  const next = mergeLearnedPreference(current, input)
  if (core && next === current) return true
  const provider = createNativeKnowledgeProvider(deps.prisma, {
    readMarkdownAttachment: async (attachmentId, organizationId) =>
      (await files.openStream(attachmentId, organizationId))?.stream ?? null,
    onVersionChunksReplaced: async (tx, event) => {
      await enqueueQueueJob(tx, {
        idempotencyKey: knowledgeEmbeddingJobKey(event.pageId, event.versionId, 'consolidation'),
        payload: {
          ...event,
          origin: {
            actorId: input.userId,
            actorType: 'user',
            agentId: input.agentId,
            requestId: deps.origin.requestId,
            runId: input.runId,
            systemComponent: 'memory-consolidation',
            teamId: input.teamId,
            userId: input.userId,
          },
        },
        topic: KNOWLEDGE_EMBED_TOPIC,
      })
    },
  })
  await writeCanonicalAgentCore(deps.prisma, provider, files, {
    actor: { organizationId: input.organizationId, teamId: input.teamId, userId: input.userId },
    agentId: input.agentId,
    attribution: deps.origin,
    organizationId: input.organizationId,
    ...(input.document === 'personality' ? { speakingStyle: next } : { systemPrompt: next }),
    userId: input.userId,
  })
  return true
}
