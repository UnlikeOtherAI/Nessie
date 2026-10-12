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
    return { toolName, inputSummary, outputPreview: JSON.stringify(result) }
  })
  if (toolName === 'skill_read') return wrapTool(inputSummary, async () => {
    const result = await readPublishedPlatformSkill(context.prisma, ReadPlatformSkillSchema.parse(args))
    context.consumedSources?.recordAdmittedVersion?.({ kind: 'platform_skill_version',
      id: result.versionId, version: result.releaseId, hash: result.contentHash })
    return { toolName, inputSummary, outputPreview: JSON.stringify(result) }
  })
  return null
}
