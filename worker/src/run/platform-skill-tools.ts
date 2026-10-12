import { listPlatformSkills, readPublishedPlatformSkill } from '@nessie/knowledge'
import { PlatformSkillCatalogueQuerySchema, ReadPlatformSkillSchema } from '@nessie/schemas'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { wrapTool } from './tool-util.js'

/** Read-only, global instructional material; no tenant documents or management path. */
export const dispatchPlatformSkillTool = (
  toolName: string, args: Record<string, unknown>, context: BuiltinToolRuntimeContext, inputSummary: string,
): Promise<AgenticToolResult> | null => {
  if (toolName === 'skills_list') return wrapTool(inputSummary, async () => {
    const result = await listPlatformSkills(context.prisma, PlatformSkillCatalogueQuerySchema.parse(args), true)
    while (JSON.stringify(result).length > 28_000 && result.data.length > 1) {
      result.data.pop()
      result.meta.hasMore = true
      result.meta.nextCursor = result.data.at(-1)!.id
    }
    return { toolName, inputSummary, outputPreview: JSON.stringify(result) }
  })
  if (toolName === 'skill_read') return wrapTool(inputSummary, async () => {
    const result = await readPublishedPlatformSkill(context.prisma, ReadPlatformSkillSchema.parse(args))
    context.consumedSources?.recordAdmittedVersion?.({ kind: 'platform_skill_version',
      id: result.versionId, version: result.releaseId, hash: result.contentHash })
    const { body, ...receipt } = result
    const header = { ...receipt, references: receipt.references.slice(0, 8),
      referencesAvailable: receipt.references.length, referencesListed: Math.min(receipt.references.length, 8) }
    return { toolName, inputSummary, outputPreview: `${JSON.stringify(header)}\n\n${body}` }
  })
  return null
}
