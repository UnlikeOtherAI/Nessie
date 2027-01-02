import type { PrismaClient } from '@prisma/client'
import {
  assertAgentSkillAllowed, authorizePublishedPlatformSkillMetadata, formatPlatformSkillCatalogue,
  listAgentPublishedSkills, platformSkillCatalogueMetadataHash,
} from '@nessie/knowledge'
import { createConsumedSourceSink, type AdmittedSourceVersion } from './disclosure-basis.js'
import { sourceReceiptFromSink } from './context-source-receipt.js'
import type { RunContext } from './types.js'

/** A thin directory uses at most a sixteenth of estimated input characters, independently of required bodies. */
export const runSkillIndexCharacterBudget = (context: RunContext): number => {
  const inputTokens = (context.run.modelContextWindowTokens ?? 32_000)
    - (context.run.modelMaxOutputTokens ?? 8_000)
  return Math.max(0, Math.min(8_000, Math.floor(inputTokens / 4)))
}

/** Tool policy decides whether discovery exists; absence of run admission never means an unscoped catalogue. */
export const loadRunSkillIndex = async (
  prisma: PrismaClient, context: RunContext, hasPlatformSkills: boolean,
): Promise<void> => {
  context.publishedSkillIndex = undefined
  context.publishedSkillIndexSources = undefined
  if (!hasPlatformSkills || context.emailTriggerReply || !context.admittedSkillReleases) return
  const ids = context.admittedSkillIds?.filter(id => Boolean(context.admittedSkillReleases?.[id])) ?? []
  const maxCharacters = runSkillIndexCharacterBudget(context)
  if (!ids.length || !maxCharacters) return
  const page = await listAgentPublishedSkills(prisma, context.agent.id, { limit: 20 },
    ids, context.admittedSkillReleases)
  let index: ReturnType<typeof formatPlatformSkillCatalogue>
  try {
    index = formatPlatformSkillCatalogue(page, { maxCharacters })
  } catch (error) {
    // A window too small for the empty metadata envelope gets the ordinary reader doorway only.
    if (error instanceof RangeError) return
    throw error
  }
  context.publishedSkillIndex = index
  const sink = createConsumedSourceSink()
  for (const row of index.data) {
    const source: AdmittedSourceVersion = { kind: 'platform_skill_release', id: row.id,
      version: row.releaseId, hash: platformSkillCatalogueMetadataHash(row) }
    context.consumedSources.recordAdmittedVersion?.(source)
    sink.recordAdmittedVersion?.(source)
  }
  context.publishedSkillIndexSources = [sourceReceiptFromSink(`skill-index:${context.run.id}`, sink)]
}

/** Metadata exposure is a separate retained source; it proves no body read or useful application. */
export const authorizeRunSkillMetadata = async (
  prisma: PrismaClient, context: RunContext, source: AdmittedSourceVersion,
): Promise<void> => {
  if (!context.admittedSkillIds?.includes(source.id)
    || !context.admittedSkillReleases?.[source.id]
    || (context.admittedSkillReleases[source.id] !== source.version
      && !context.retainedSkillMetadataHashes?.has(source.hash))) {
    throw new Error('Retained skill metadata was not admitted at this release')
  }
  await authorizePublishedPlatformSkillMetadata(prisma, source)
  await assertAgentSkillAllowed(prisma, context.agent.id, source.id, context.admittedSkillIds)
}
