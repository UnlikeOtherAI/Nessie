import { formatPlatformSkillCatalogue, listAgentPublishedSkills, platformSkillCatalogueMetadataHash,
  readAgentPublishedSkill } from '@nessie/knowledge'
import { PlatformSkillCatalogueQuerySchema, ReadPlatformSkillSchema } from '@nessie/schemas'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { wrapTool } from './tool-util.js'

type SkillContext = Pick<BuiltinToolRuntimeContext,
  'prisma' | 'agentId' | 'consumedSources' | 'admittedSkillIds' | 'admittedSkillReleases'>

/** Read-only, global instructional material; no tenant documents or management path. */
export const dispatchPlatformSkillTool = (
  toolName: string, args: Record<string, unknown>, context: SkillContext, inputSummary: string,
): Promise<AgenticToolResult> | null => {
  if (toolName === 'skills_list') return wrapTool(inputSummary, async () => {
    const result = await listAgentPublishedSkills(context.prisma, context.agentId,
      PlatformSkillCatalogueQuerySchema.parse(args), context.admittedSkillIds, context.admittedSkillReleases)
    const output = formatPlatformSkillCatalogue(result,
      { cursor: typeof args.cursor === 'string' ? args.cursor : null })
    for (const row of output.data) context.consumedSources?.recordAdmittedVersion?.({
      kind: 'platform_skill_release', id: row.id, version: row.releaseId,
      hash: platformSkillCatalogueMetadataHash(row),
    })
    return { toolName, inputSummary, outputPreview: JSON.stringify(output) }
  })
  if (toolName === 'skill_read') return wrapTool(inputSummary, async () => {
    const result = await readAgentPublishedSkill(context.prisma, context.agentId,
      ReadPlatformSkillSchema.parse(args), context.admittedSkillIds, context.admittedSkillReleases)
    context.consumedSources?.recordAdmittedVersion?.({ kind: 'platform_skill_version',
      id: result.versionId, version: result.releaseId, hash: result.contentHash })
    const { body, ...receipt } = result
    const header = { ...receipt, source: undefined, classification: undefined,
      references: receipt.references.slice(0, 8),
      referencesAvailable: receipt.references.length, referencesListed: Math.min(receipt.references.length, 8) }
    return { toolName, inputSummary, outputPreview: `${JSON.stringify(header)}\n\n${body}` }
  })
  return null
}
