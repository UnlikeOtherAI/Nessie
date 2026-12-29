import type { devT3Connection } from '@nessie/mcp-manage'
import { authorizeDevThread } from './dev-thread-authority.js'
import { discoverImports, sameRepository } from './dev-ticket-import.js'
import { verifyReleasedMerge } from './dev-ticket-merged-evidence.js'
import { publisher } from './dev-ticket-pull-request.js'
import { currentWorkspace, endedWriter, readWriter } from './dev-ticket-writer.js'
import type { TicketWorkspace, WorkspaceReader } from './dev-ticket-workspace.js'
import { launchConversationScope } from './executor-host-output.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

/** A failed open-PR transfer may instead be a merge. A verified merge requires no new writer. */
export async function inspectPreviousLaunch(ctx: BuiltinToolRuntimeContext, input: {
  workId: string; taskId: string; branch: string; route: TicketWorkspace
  readRoutes: WorkspaceReader; connect: typeof devT3Connection
}) {
  const { prisma: db, mcpSecrets, executorCommandEncryptionSecret: encryption } = ctx
  const { workId, taskId, branch, readRoutes, connect } = input
  const previous = await db.devTicketWriter.findFirst({ where: { workId, taskId, branch,
    source: 't3', sessionId: { not: null }, noWork: false, workUnitId: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true } })
  const writer = previous && await readWriter(db, previous.id)
  if (!writer?.releasedAt || !writer.withdrawnAt || !mcpSecrets || !encryption) return
  const link = await db.devThreadLink.findUniqueOrThrow({ where: { id: writer.id } })
  const validate = async () => {
    const auth = await authorizeDevThread(ctx, link.environmentId, taskId)
    if (auth.workId !== workId || auth.projectId !== writer.projectId || auth.teamId !== writer.teamId
      || writer.agentId !== ctx.agentId || !sameRepository(writer.intent.repository, input.route.repository)
      || !ctx.consumedSources) throw new Error('No access to the prior ticket session.')
    // A replacement launch already carries a new active grant. Allow prior-session
    // merge and import guards to run once the old writer is withdrawn and released,
    // while still requiring current launch authority on the prior Computer.
    const { rotated } = await endedWriter(db, writer, link, { allowGrantRotation: true })
    return { auth, rotated, route: await currentWorkspace(db, writer, link, readRoutes, { allowGrantRotation: true }) }
  }
  return {
    verify: writer.prNumber ? async () => {
      const { route } = await validate()
      const evidence = await verifyReleasedMerge(writer, await publisher(route, { maxReadBytes: 2_000_000 }))
      await validate()
      ctx.consumedSources!.addHostOutputScope(launchConversationScope(ctx.channel.id))
      return evidence
    } : null,
    guard: async () => {
      if (!writer.intent.importWatch && !(await readRoutes(writer)).some(r => r.environmentId !== link.environmentId
        && r.isolation === 'stock' && sameRepository(r.repository, writer.intent.repository))) return
      const { auth, rotated, route } = await validate()
      const scan = await discoverImports({ writer, link, db, route, resolver: mcpSecrets.resolver, encryption,
        connect, readRoutes, triggerId: auth.triggerId, ownerUserId: auth.ownerUserId, allowGrantRotation: true })
      if (scan.incomplete || scan.candidates.length) {
        throw new Error(rotated
          ? 'An earlier session from a rotated grant may still have an active copy or an unreachable Computer. '
            + 'Have a person finish or archive the copy in T3 Code, bring the Computer back online, or restore '
            + 'its access, then retry dev_thread_start. Do not launch another writer.'
          : 'Check the previous session with dev_thread_read imports:true. Do not launch another writer.')
      }
    },
  }
}
