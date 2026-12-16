import { readDevBuilds } from '@nessie/executor-manage'
import { BUILD_READS, buildDetail, buildListPage } from '@nessie/schemas'
import type { McpToolDefinition } from '../tool-context.js'
import { requireScope } from '../scopes.js'

export const devBuildTools: McpToolDefinition[] = BUILD_READS.map(({ name, title, description, schema }) => ({
  name, title, description, effect: 'read', requiredScope: 'coding_sessions_read', inputSchema: schema.shape,
  async run(context, input) {
    requireScope(context.scopes, 'coding_sessions_read')
    if (context.actorContext.actor.actorType !== 'user' || !context.actorContext.tenant.teamId) {
      throw new Error('Dev requires an admitted person in a selected team.')
    }
    const args = schema.parse(input)
    const id = 'buildId' in args ? args.buildId : undefined
    const report = await readDevBuilds({ db: context.prisma, actor: context.actorContext,
      encryption: context.encryptionKeyRing, ...('taskId' in args && args.taskId ? { taskId: args.taskId } : {}) }, id)
    if (!id) return buildListPage(report, args)
    const job = report.jobs[0]
    return job ? buildDetail(report, job, context.adminOrigin ?? null, args.buildEvidence) : { error: 'Build unavailable.' }
  },
}))
