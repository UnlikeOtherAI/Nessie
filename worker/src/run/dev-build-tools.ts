import { readDevBuilds } from '@nessie/executor-manage'
import { DevBuildId } from '@nessie/schemas'
import { devRunTeam } from './dev-thread-authority.js'
import { launchConversationScope } from './executor-host-output.js'
import { actorContextInTeam } from './pa-tools/access.js'
import { requireDelegatedExecutorSurface } from './pa-tools/executor-human-surface.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

export const delegatedBuilds = async (context: BuiltinToolRuntimeContext, id?: string) => {
  const { consumedSources, executorCommandEncryptionSecret: encryption } = context
  const teamId = devRunTeam(context)
  const unattended = !context.run.originatingUserId && context.actorContext.actor.actorType === 'agent'
  const actor = unattended ? actorContextInTeam(context.actorContext, teamId)
    : await requireDelegatedExecutorSurface(context)
  if (!encryption || !consumedSources || actor.tenant.teamId !== teamId) {
    throw new Error('Builds are unavailable in this conversation.')
  }
  const report = await readDevBuilds({
    db: context.prisma, actor, encryption,
    agentRun: unattended
      ? { runId: context.run.id, agentId: context.agentId, channelId: context.channel.id } : undefined,
    onProject: scopeId => consumedSources.add({ scopeType: 'project', scopeId }),
  }, id)
  if (actor.actor.actorType === 'user') consumedSources.add({ scopeType: 'user', scopeId: actor.actor.actorId })
  consumedSources.addHostOutputScope(launchConversationScope(context.channel.id))
  return report
}

export const runDevBuildTool = async (context: BuiltinToolRuntimeContext, toolName: string,
  args: Record<string, unknown>): Promise<ToolExecutionResult> => {
  const id = toolName === 'dev_builds' ? undefined : DevBuildId.parse(args.buildId)
  const report = await delegatedBuilds(context, id)
  if (id && !report.jobs.length) throw new Error('Build unavailable.')
  const result = toolName === 'dev_build_stop_request'
    ? { requiresHumanConfirmation: true, reviewPath: '/dev/builds/' + id, stopSent: false }
    : { ...report, untrustedFields: ['name', 'project', 'label'] }
  return { toolName, inputSummary: id ?? '', outputPreview: JSON.stringify(result) }
}
