import { ProjectSetupInput, readProjectSetup } from '@nessie/mcp-manage'
import { DEV_SECTION_SCOPE } from '@nessie/runtime'
import { isConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { authorizeSetupTurn, DevThreadDenied, isManagerSetupTurn } from '../dev-thread-authority.js'
import { liveRequesterOf } from '../execute/requester-authority.js'
import { launchConversationScope } from '../executor-host-output.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveOperatorAwareMember } from './project-operator.js'
import { result } from './ticket-context.js'

const denied = () => new Error('Open the selected project with the original requester and check Project operator access.')

export const runProjectSetupRead = async (ctx: BuiltinToolRuntimeContext, args: Record<string, unknown>) => {
  const input = ProjectSetupInput.parse(args)
  const sources = ctx.consumedSources
  if (!sources || !isConsumedSourceSink(sources)) throw denied()
  const asker = liveRequesterOf(sources, ctx.actorContext)
  if (!asker || asker.messageId !== ctx.run.messageId) throw denied()
  const { face, member, operatorProjectId } = await resolveOperatorAwareMember(ctx, 'project_setup_read')
  if (member.userId !== asker.userId || ctx.actorContext.tenant.teamId !== member.teamId) throw denied()
  const operator = face === 'project_operator'
  let privateChat = false
  if (operator) {
    if (ctx.agentId !== input.agentId) throw denied()
    const live = await authorizeSetupTurn(ctx, ctx.signal ?? new AbortController().signal, input.projectId)
      .catch((error: unknown) => { throw error instanceof DevThreadDenied ? denied() : error })
    if (!live || live.member.userId !== member.userId) throw denied()
    privateChat = live.privateChat
  } else if (face !== 'global_agent' || input.resume || !await isManagerSetupTurn(ctx, asker)) throw denied()
  if (input.resume && (privateChat || !operatorProjectId)) throw denied()
  const setup = await readProjectSetup({ db: ctx.prisma, actor: member.actorContext, resolver: ctx.mcpSecrets?.resolver,
    encryption: ctx.executorCommandEncryptionSecret, humanAuthority: ctx.humanAuthorityAdmission }, input,
    privateChat ? 'private' : operator ? 'project' : 'manager')
  if (!setup) throw denied()
  const sink = sources.assembled()
  sink.add({ scopeType: 'project', scopeId: input.projectId })
  sink.add({ scopeType: 'user', scopeId: member.userId })
  if (setup.t3.granted || setup.computerAssigned) {
    sink.add({ scopeType: DEV_SECTION_SCOPE, scopeId: member.teamId })
    sink.addHostOutputScope(launchConversationScope(ctx.channel.id))
  }
  return result('project_setup_read', '', JSON.stringify(setup))
}
