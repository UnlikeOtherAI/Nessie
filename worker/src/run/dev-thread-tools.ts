import { coordinationSession, stopCoordination } from './dev-ticket-coordination.js'
import { clearProvenStalePending, clearProvenStalePendingPage } from './dev-ticket-stale-pending.js'
import { outgoingTicketLineage, specialistSourceIds } from './dev-ticket-audience.js'
import { coordinateTicketThread } from './dev-ticket-coordination-tools.js'
import { reviewInput, reviewTicket } from './dev-ticket-review.js'
import { launchConversationScope } from './executor-host-output.js'
import type { DevThreadLink, Prisma } from '@prisma/client'
import { inspectTransfers, settleTransfer } from './dev-ticket-transfer.js'
import { inspectImports, relinkImport } from './dev-ticket-import-tools.js'
import { recoverTicketThread } from './dev-ticket-recovery.js'
import { provisionDecision } from './dev-ticket-provision.js'
import { liveDevThreadStates, devThreadAdmission, interruptPausedDevThreads, lockT3PhysicalThread,
  physicalT3OrganizePolicy, readDevTicketUsage } from '@nessie/executor-manage'
import { recordTicketMerge } from './dev-ticket-record-merge.js'
import { recordSettledMove } from './dev-ticket-settled-move.js'
import { launchTicketThread } from './dev-ticket-launch.js'
import { configureTicketThread, followThreadConfig } from './dev-ticket-config.js'
import { followHandedOffSession } from './dev-ticket-handoff.js'
import { moveTicketThread } from './dev-ticket-move.js'
import { followSession, sessionMovedOn, withheldTurn } from './dev-ticket-follow.js'
import { currentWorkspace, currentWriter, endedWriter, finishedBehindQueue, idleBehindCancelledQueue, readWriter,
  recordThreadEvidence, strayBranch, unlinkedPull } from './dev-ticket-writer.js'
import { authorizeEndedMergedHostRead } from './dev-ticket-archive.js'
import { mergedTicketEvidence, verifyReleasedMerge } from './dev-ticket-merged-evidence.js'
import { readTicketPullRequestDetail } from './dev-ticket-pr-read.js'
import { publication, publisher, publishTicket, releasedPublication } from './dev-ticket-pull-request.js'
import { digest, ticketWorkspaces, type TicketWorkspace, type WorkspaceReader } from './dev-ticket-workspace.js'
import { z } from 'zod'
import { DevT3Error, DevT3Refusal, devT3Connection, linkedDevInterrupt, linkedThreadLog,
  queuedBehindWriter, ticketChildApprovals, ticketTimeline, t3TurnBusy } from '@nessie/mcp-manage'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { settleDevThreadSend, settleRefusedSend } from './dev-thread-send-receipt.js'
import { changeTicketReference, ticketReferences } from './dev-ticket-references.js'
import { runDevThreadOrganize, withProjectGroup } from './dev-thread-organize.js'
import { authorizeDevThread, hasDevTicketLaunchTool, mayGroupDevThreads } from './dev-thread-authority.js'
import { compactLogEntries } from './dev-thread-read-compact.js'

const id = z.string().uuid()
const message = z.string().min(1).max(20_000)
const linkArgs = z.object({ sessionId: id }).strict()
const importRef = z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-a[a-f0-9]{3}-[a-f0-9]{12}$/)
// Older in-flight tool calls can still identify a copy by its original fingerprint.
const importSelector = { importRef: importRef.optional(), importToken: z.string().regex(/^[a-f0-9]{64}$/).optional() }
const completedPull = publication.extend({ pullRequestUrl: z.string().url().max(1024), merged: z.literal(true),
  settlementRef: importRef.optional() })
const followUp = z.object({ number: z.number().int().positive().max(2147483647),
  head: z.string().regex(/^[a-f0-9]{40}$/), reopenSettledAt: z.string().datetime().optional() }).strict()
const relinkArgs = linkArgs.extend({ ...importSelector, settleOnly: z.literal(true).optional(),
  followUp: followUp.optional() })
  .refine(input => !input.followUp || !!input.importRef && !input.settleOnly)
  .refine(input => !!input.importRef !== !!input.importToken)
const transferArgs = linkArgs.extend({ action: z.literal('settle'), retire: z.literal(true), transferRef: importRef })
const readArgs = linkArgs.extend({
  transfers: z.literal(true).optional(), pullRequest: z.literal(true).optional(),
  limit: z.number().int().min(1).max(100).default(10), before: z.string().optional(), after: z.string().optional(),
  mergedEvidence: z.boolean().optional(), imports: z.boolean().optional(), verbose: z.boolean().optional(),
  ...importSelector,
}).refine(input => !(input.importToken && input.importRef), 'Select only one copy.')
  .refine(input => !(input.importRef || input.importToken) || input.imports, 'Use importRef with imports:true.')
  .refine(input => !(input.imports && input.mergedEvidence), 'Check imports and merged evidence separately.')
  .refine(input => !input.pullRequest || !(input.imports || input.mergedEvidence || input.transfers),
    'Check pullRequest separately.')
  .refine(input => !input.transfers || !(input.imports || input.mergedEvidence), 'Check transfers separately.')
  .refine(input => !(input.imports || input.mergedEvidence || input.transfers || input.pullRequest)
    || (input.before === undefined && input.after === undefined), 'Use before and after only for activity pages.')

const requestScope = (auth: Awaited<ReturnType<typeof authorizeDevThread>>) => ({
  id: auth.env.id, teamId: auth.teamId, organizationId: auth.organizationId, instanceId: auth.env.instanceId,
})

export async function runDevThread(name: string, args: unknown, ctx: BuiltinToolRuntimeContext,
  connect = devT3Connection, readRoutes: WorkspaceReader = ticketWorkspaces(ctx.prisma), host = publisher) {
  if (args && typeof args === 'object') {
    if (name === 'dev_thread_read' && 'references' in args) return ticketReferences(ctx, args)
    if (name === 'dev_thread_organize' && 'action' in args
      && (args.action === 'reference' || args.action === 'unreference')) return changeTicketReference(ctx, args)
  }
  const transfer = name === 'dev_thread_organize' && args && typeof args === 'object' && 'transferRef' in args
    ? transferArgs.parse(args) : undefined
  if (name === 'dev_thread_organize' && !transfer || name === 'dev_thread_group') {
    return runDevThreadOrganize(name, args, ctx, connect, readRoutes, host)
  }
  const { prisma, mcpSecrets } = ctx
  if (name === 'dev_thread_provision') return provisionDecision(ctx, args)
  if (!mcpSecrets) throw new Error('T3 Code connections are unavailable.')
  const read = name === 'dev_thread_read' ? readArgs.parse(args) : undefined
  const relink = relinkArgs.safeParse(args)
  if (name === 'dev_thread_recover' && !relink.success) {
    if (args && typeof args === 'object'
      && ('sessionId' in args || 'importRef' in args || 'importToken' in args
        || 'settleOnly' in args || 'followUp' in args)) {
      throw new Error('Use dev_thread_read with the original sessionId and imports:true. '
        + 'For a verified idle copy, retry dev_thread_recover with only sessionId and its current importRef. '
        + 'For cleanup after merge and release, also pass settleOnly:true. Verify the settlement receipt.')
    }
    return withProjectGroup(await recoverTicketThread(ctx, args, connect, readRoutes), ctx, connect, readRoutes, host)
  }
  if (name === 'dev_thread_start') {
    return withProjectGroup(await launchTicketThread(ctx, args, connect, readRoutes), ctx, connect, readRoutes, host)
  }
  const { sessionId } = linkArgs.strip().parse(args)
  const initialLink = await prisma.devThreadLink.findFirst({ where: { id: sessionId,
    organizationId: ctx.actorContext.tenant.organizationId } })
  if (!initialLink?.threadId) throw new Error('No access to this ticket thread.')
  let link: DevThreadLink = initialLink
  let auth = await authorizeDevThread(ctx, link.environmentId, link.taskId)
  const writer = await readWriter(prisma, sessionId)
  if (auth.teamId !== link.teamId || auth.projectId !== link.projectId || auth.workId && link.agentId !== ctx.agentId
    || writer && writer.workId !== auth.workId || !await prisma.run.count({ where: {
      id: link.runId, agentId: link.agentId, ticketWorkId: auth.workId } })) throw new Error('Stale ticket session.')
  const ended = !!writer?.withdrawnAt && (!!transfer || name === 'dev_thread_read'
    || name === 'dev_thread_recover' || name === 'dev_thread_publish')
  const mergedHostRead = (ended && name === 'dev_thread_publish') || !!read?.mergedEvidence || !!read?.pullRequest
  let route: TicketWorkspace | undefined
  let allowGrantRotation = false
  const revalidate = async () => {
    await authorizeDevThread(ctx, link.environmentId, link.taskId)
    if (writer && ended && mergedHostRead) {
      allowGrantRotation = (await authorizeEndedMergedHostRead(prisma, writer, link)).allowGrantRotation
    } else if (writer && ended) await endedWriter(prisma, writer, link)
    else if (writer) route = await currentWriter(prisma, writer, link, readRoutes)
  }
  await revalidate()
  if (mergedHostRead) {
    if (!writer || !ctx.consumedSources) throw new Error('No ticket writer for this session.')
    const workspace = await currentWorkspace(prisma, writer, link, readRoutes, { allowGrantRotation })
    const request = await host(workspace, { maxReadBytes: 2_000_000 })
    const evidence = name === 'dev_thread_publish'
      ? await verifyReleasedMerge(writer, request, releasedPublication.parse(args))
      : read?.pullRequest ? await readTicketPullRequestDetail(writer, request)
        : await mergedTicketEvidence(writer, request)
    await revalidate()
    await currentWorkspace(prisma, writer, link, readRoutes, { allowGrantRotation })
    ctx.consumedSources.addHostOutputScope(launchConversationScope(ctx.channel.id))
    return evidence
  }
  if (name === 'dev_thread_recover' || read?.imports || read?.transfers || transfer) {
    if (!writer || !ctx.consumedSources || !ctx.executorCommandEncryptionSecret || !auth.triggerId) {
      throw new Error('Ticket import verification requires an authorized ticket session.')
    }
    const deps = { db: prisma, writer, link, readRoutes, connect, resolver: mcpSecrets.resolver,
      route: await currentWorkspace(prisma, writer, link, readRoutes), triggerId: auth.triggerId,
      ownerUserId: auth.ownerUserId, encryption: ctx.executorCommandEncryptionSecret }
    ctx.consumedSources.addHostOutputScope(launchConversationScope(ctx.channel.id))
    if (read?.transfers) return inspectTransfers(ctx, deps, host)
    if (transfer) return settleTransfer(ctx, deps, transfer.transferRef, host)
    if (name === 'dev_thread_recover' && relink.success) {
      const relinked = await relinkImport(ctx, deps, relink.data.importRef ?? relink.data.importToken!,
        relink.data.settleOnly, relink.data.followUp, host)
      return 'readOnly' in relinked ? relinked : withProjectGroup(relinked, ctx, connect, readRoutes, host)
    }
    if (writer.pendingTurn && !ended && !read?.importRef && !read?.importToken) {
      const origin = await connect(prisma, deps.resolver, auth.organizationId, auth.env.instanceId, auth.triggerId)
      if (origin.credentialDigest !== link.credentialDigest) throw new Error('The T3 sign-in changed.')
      return recordSettledMove(ctx, deps, origin.client, null, host)
    }
    return inspectImports(ctx, deps, read?.importRef ?? read?.importToken, host)
  }
  const coordinated = writer && await coordinationSession(prisma, writer)
  if (name === 'dev_thread_move') {
    if (!writer) throw new Error('No writer reservation for this session.')
    return withProjectGroup(await moveTicketThread(ctx, writer, link, auth, args, connect, readRoutes),
      ctx, connect, readRoutes, host)
  }
  let unresolved = false
  const tryFollowHandoff = async (destination?: { environmentId: string; threadId: string } | null) => {
    if (!writer || ended || coordinated?.kind === 'session' || !route || !ctx.executorCommandEncryptionSecret) return null
    const moved = await followHandedOffSession({
      db: prisma, writer, link, route, readRoutes, destination, resolver: mcpSecrets.resolver,
      connect, encryption: ctx.executorCommandEncryptionSecret, unresolved: () => { unresolved = true },
      triggerId: auth.triggerId, ownerUserId: auth.ownerUserId,
    })
    if (!moved) return null
    Object.assign(writer, moved.writer)
    link = moved.link
    auth = await authorizeDevThread(ctx, link.environmentId, link.taskId)
    route = await currentWriter(prisma, writer, link, readRoutes)
    client = moved.client
    credentialDigest = moved.credentialDigest
    return moved.page
  }
  let client!: Awaited<ReturnType<typeof connect>>['client']
  let credentialDigest = ''
  try {
    const connection = await connect(prisma, mcpSecrets.resolver, auth.organizationId,
      auth.env.instanceId, auth.triggerId)
    client = connection.client
    credentialDigest = connection.credentialDigest
  } catch (error) {
    if (!(error instanceof DevT3Error) || !await tryFollowHandoff()) throw error
  }
  if (writer && credentialDigest !== link.credentialDigest) throw new Error('The T3 sign-in changed.')
  const checkAdmission = async (tx: Prisma.TransactionClient, settledMove?: 'origin') => {
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${auth.env.id}::uuid FOR UPDATE`
    const env = await tx.devEnvironment.findFirstOrThrow({ where: requestScope(auth) })
    const row = await tx.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })
    const active = liveDevThreadStates.some(state => state === row.state)
    const reason = await devThreadAdmission(tx, ctx.executorCommandEncryptionSecret, env, link.taskId,
      auth.ownerUserId, { id: link.id, active, settledMove })
    if (reason) throw new Error(reason)
  }
  const admission = () => prisma.$transaction(checkAdmission)
  /** The record follows a session that carried on or switched model/machine by itself. */
  const follow = async (page: Awaited<ReturnType<typeof client.read>>) => {
    if (page.thread.movedTo) throw new Error('The writer moved. Use dev_thread_recover with refresh to verify its new Computer.')
    if (writer && sessionMovedOn(writer, page.thread)) {
      Object.assign(writer, await followSession(prisma, client, writer, link, page))
    }
    if (writer && !ended && route) {
      const synced = await followThreadConfig(prisma, writer, link, route, page, ctx.executorCommandEncryptionSecret)
      if (synced.changed) { Object.assign(writer, synced.writer); link = synced.link }
    }
    return page
  }
  const readActiveThread = async () => {
    try {
      const page = await client.read(link.threadId!, { limit: 1 }, 50)
      if (page.thread.movedTo || page.thread.archived || page.thread.settled || page.thread.readOnly) {
        const moved = await tryFollowHandoff(page.thread.movedTo)
        if (moved) return moved
        if (unresolved && (page.thread.archived || page.thread.movedTo)) {
          throw new Error('Moved or retired. Check dev_thread_read with imports:true. Do not launch another writer.')
        }
      }
      return page
    } catch (error) {
      const lost = error instanceof DevT3Error || (error instanceof DevT3Refusal && error.code === 'thread_not_found')
      if (lost) {
        const moved = await tryFollowHandoff()
        if (moved) return moved
      }
      throw error
    }
  }
  const confirmWorkspace = async (delivery = true) => {
    if (!writer || !link.threadId) throw new Error('No writer reservation for this session.')
    const page = await follow(await readActiveThread())
    await revalidate()
    if (page.thread.archived || page.thread.settled) {
      throw new Error('This T3 thread was retired. Inspect dev_thread_read with imports:true before retrying.')
    }
    const stray = delivery && strayBranch(writer, page.thread)
    if (stray) throw new Error(stray)
    if (writer.lastRunId && sessionMovedOn(writer, page.thread) && page.thread.activeRunId === writer.lastRunId
      && page.recentRuns?.some(run => run.runId === page.thread.latestRunId
        && run.status === 'queued' && !run.startedAt)) {
      throw new Error('The writer is still working with a follow-up queued. Wait for the next ticket wake. '
        + 'Do not retry, recover, interrupt or replace this session.')
    }
    const moved = sessionMovedOn(writer, page.thread)
      && !(coordinated?.kind !== 'session' && idleBehindCancelledQueue(writer, page))
    if (!page.thread.worktreePath || delivery && page.thread.branch !== writer.branch
      || page.thread.providerInstanceId !== writer.intent.provider || page.thread.model !== writer.intent.choice.model
      || moved) {
      throw new Error('T3 writer workspace is not confirmed.')
    }
    const normalized = await clearProvenStalePendingPage(prisma, client, writer, page)
    await recordThreadEvidence(prisma, writer, normalized)
    return normalized
  }
  if (name === 'dev_thread_coordinate' || name === 'dev_thread_send' && coordinated?.kind === 'session') {
    if (writer && !coordinated && z.object({ action: z.literal('status') }).safeParse(args).success) {
      return { next: null, items: [], notice: 'No classified questions yet. Nessie wakes this ticket when one is ready.' }
    }
    if (!writer || !coordinated) throw new Error('No pending question or specialist assignment.')
    return coordinateTicketThread(ctx, writer, link, coordinated, readRoutes, client, name, args)
  }
  switch (name) {
    case 'dev_thread_review': {
      const input = reviewInput.parse(args)
      if (!writer) throw new Error('No writer reservation for this session.')
      await admission()
      const page = await confirmWorkspace()
      if (page.thread.activeRunId === undefined || t3TurnBusy(page.thread)) {
        throw new Error('Wait for the writer to finish.')
      }
      const result = await reviewTicket(prisma, writer, link, input.head, ctx.run.id, readRoutes,
        revalidate, client, undefined, input.workflowRequestId ? { id: input.workflowRequestId, ctx } : undefined,
        mayGroupDevThreads(ctx.resolvedBuiltinToolIds), ctx)
      ctx.consumedSources!.addHostOutputScope(launchConversationScope(ctx.channel.id))
      return result
    }
    case 'dev_thread_publish': {
      const merged = completedPull.safeParse(args)
      const input = merged.success ? merged.data : publication.parse(args)
      if (writer?.pendingTurn && merged.success && !ended && auth.triggerId && ctx.consumedSources
        && ctx.executorCommandEncryptionSecret && coordinated?.kind !== 'session' && !writer.withdrawnAt) {
        await prisma.$transaction(tx => checkAdmission(tx, 'origin'))
        ctx.consumedSources.addHostOutputScope(launchConversationScope(ctx.channel.id))
        return recordSettledMove(ctx, { db: prisma, writer, link, readRoutes, connect, resolver: mcpSecrets.resolver,
          route: await currentWriter(prisma, writer, link, readRoutes), triggerId: auth.triggerId,
          ownerUserId: auth.ownerUserId, encryption: ctx.executorCommandEncryptionSecret }, client, merged.data, host)
      }
      if (!writer || writer.pendingTurn) throw new Error('Reconcile the original writer first.')
      await admission()
      const page = await confirmWorkspace()
      if (merged.success) {
        if (!hasDevTicketLaunchTool(ctx.resolvedBuiltinToolIds) || coordinated?.kind === 'session') {
          throw new Error('A ticket writer grant is required for merged PR recovery.')
        }
        // This can be the first observation after launch. confirmWorkspace
        // just pinned this exact path with the current session and run.
        const confirmed = { ...writer, worktree: writer.worktree ?? page.thread.worktreePath ?? null }
        return recordTicketMerge(ctx, confirmed, link, merged.data, readRoutes,
          async () => clearProvenStalePendingPage(prisma, client, confirmed,
            await client.read(link.threadId!, { limit: 1 }, 50)), revalidate, host)
      }
      const working = page.thread.activeRunId === undefined || t3TurnBusy(page.thread) || !page.recentRuns?.some(r =>
        r.startedAt && r.runId === writer.lastRunId && r.status === 'completed')
      return publishTicket(prisma, writer, link, input, readRoutes, async () => {
        await revalidate()
        await admission()
      }, host, working)
    }
    case 'dev_thread_configure': {
      if (!writer) throw new Error('No writer reservation for this session.')
      await follow(await readActiveThread())
      return configureTicketThread(ctx, writer, link, client, args, checkAdmission, readRoutes)
    }
    case 'dev_thread_read': {
      const page = read!
      const stray: { notice?: string; childApprovalPending?: true } = {}
      if (writer && !ended) await follow(await readActiveThread())
      const log = await linkedThreadLog(prisma, client, link, page, null, async response => {
        if (!writer) return
        if (ended) {
          await revalidate()
          const endedPull = unlinkedPull(writer, response.thread)
          stray.notice = ['This session has ended and takes no more messages. Its record stays readable.', endedPull]
            .filter(Boolean).join(' ')
          return
        }
        if (writer.pendingTurn) throw new Error('Reconcile the original T3 turn before reading results.')
        if (sessionMovedOn(writer, response.thread) && !queuedBehindWriter(response, writer.lastRunId)
          && !finishedBehindQueue(writer, response)) {
          throw new Error('The session just started another turn. Read it again.')
        }
        await revalidate()
        response.thread = await clearProvenStalePending(
          prisma, client, writer, response.thread, response.items, { allowActiveRun: true },
        )
        await recordThreadEvidence(prisma, writer, response)
        const notices = [strayBranch(writer, response.thread), unlinkedPull(writer, response.thread),
          await withheldTurn(prisma, writer, link)].filter(Boolean)
        if ((await ticketChildApprovals(client, response, writer.lastRunId)).length) {
          stray.childApprovalPending = true
          notices.push('A T3 subagent needs approval or input. Nessie routes a private notice to the owner. '
            + 'Check privateCardDelivered in dev_thread_coordinate status. Do not send a duplicate.')
        }
        if (notices.length) stray.notice = notices.join(' ')
      })
      await revalidate()
      ctx.consumedSources!.addHostOutputScope(launchConversationScope(ctx.channel.id))
      return {
        ...log,
        entries: compactLogEntries(log.entries, page.verbose === true),
        ...stray,
        ticketUsage: await readDevTicketUsage(prisma, { organizationId: link.organizationId,
          teamId: link.teamId, projectId: link.projectId, taskId: link.taskId }),
      }
    }
    case 'dev_thread_wait': {
      const input = linkArgs.extend({ timeoutMs: z.number().int().min(1).max(30_000).default(10_000) }).parse(args)
      const wait = async () => {
        let target: string | undefined
        if (writer && !writer.pendingTurn) {
          const page = await follow(await readActiveThread())
          if (writer.lastRunId && sessionMovedOn(writer, page.thread) && (
            page.thread.activeRunId === writer.lastRunId
              && queuedBehindWriter(await ticketTimeline(prisma, link, page), writer.lastRunId)
            || coordinated?.kind !== 'session' && idleBehindCancelledQueue(writer, page)
          )) target = writer.lastRunId
          await revalidate()
        }
        return client.wait(link.threadId!, input.timeoutMs, target)
      }
      let result: Awaited<ReturnType<typeof client.wait>>
      try {
        result = await wait()
      } catch (error) {
        const lost = error instanceof DevT3Error || (error instanceof DevT3Refusal && error.code === 'thread_not_found')
        if (!lost || !await tryFollowHandoff()) throw error
        result = await wait()
      }
      await revalidate()
      if (writer && result.runId !== writer.lastRunId) await follow(await readActiveThread())
      if (writer?.pendingTurn) throw new Error('Unconfirmed send. Reconcile the identical message and request key first.')
      if (writer && result.runId !== writer.lastRunId) {
        throw new Error('Wait returned a different T3 turn.')
      }
      return result
    }
    case 'dev_thread_send': {
      const { sourceDelegationIds, ...input } = linkArgs.extend({ message, requestKey: id,
        sourceDelegationIds: specialistSourceIds }).parse(args)
      if (sourceDelegationIds.length) throw new Error('Specialist sources require a coordinated ticket session.')
      if (!writer) throw new Error('No writer reservation for this session.')
      const audience = await outgoingTicketLineage({
        prisma, organizationId: auth.organizationId, teamId: auth.teamId,
        projectId: link.projectId, selfAgentId: ctx.agentId,
      }, ctx.consumedSources)
      const hash = digest(input)
      const pendingHash = digest({ ...input, projectAudience: link.projectId })
      const replay = async (tx: Prisma.TransactionClient) => {
        const saved = await tx.devTicketTurn.findUnique({ where: { writerId_requestKey: {
          writerId: writer.id, requestKey: input.requestKey,
        } } })
        if (!saved) return null
        if (saved.runId === 'superseded:' + input.requestKey) {
          throw new Error('The session moved before delivery was confirmed. Verify the work. Do not replay this send.')
        }
        if (saved.digest !== hash || !saved.receipt) throw new Error('Turn key belongs to another request.')
        const receipt = { ...saved.receipt as Record<string, unknown> }
        delete receipt.audience
        return receipt
      }
      const previous = await replay(prisma)
      if (previous) return previous
      await admission()
      await confirmWorkspace(false)
      const claimed = await prisma.$transaction(async tx => {
        await lockT3PhysicalThread(tx, link.threadId!)
        await checkAdmission(tx)
        await currentWriter(tx, writer, link, readRoutes, true)
        const stored = await replay(tx)
        if (stored) return { prior: stored, pendingDigest: null as string | null, proveAudience: false }
        const [updated] = await tx.$queryRaw<Array<{ pendingDigest: string | null }>>`
          UPDATE dev_ticket_writers
          SET pending_turn = ${input.requestKey}::uuid,
              pending_digest = CASE WHEN pending_turn IS NULL THEN ${pendingHash} ELSE pending_digest END
          WHERE id = ${link.id}::uuid AND released_at IS NULL AND withdrawn_at IS NULL
            AND (pending_turn IS NULL
              OR pending_turn = ${input.requestKey}::uuid AND pending_digest IN (${pendingHash}, ${hash}))
          RETURNING pending_digest AS "pendingDigest"`
        if (!updated) {
          throw new Error('Reconcile the pending T3 turn with the original request key and message.')
        }
        await tx.devThreadLink.update({ where: { id: link.id }, data: { state: 'starting' } })
        return {
          prior: null,
          pendingDigest: updated.pendingDigest,
          proveAudience: updated.pendingDigest === pendingHash,
        }
      })
      if (claimed.prior) return claimed.prior
      await revalidate()
      const sent = await client.send(link.threadId!, input.message, link.id + '/' + input.requestKey)
        .catch(async error => {
          throw error instanceof DevT3Refusal
            ? await settleRefusedSend(prisma, client, error, link, input.requestKey) : error
        })
      // Preserve only the returned run id if the grant changed while the message was in flight.
      // Cleanup can then wait for this exact turn without accepting a stale result.
      await prisma.$transaction(tx => settleDevThreadSend(tx, {
        writerId: writer.id,
        requestKey: input.requestKey,
        digest: hash,
        pendingDigest: claimed.pendingDigest ?? hash,
        sent,
        receipt: claimed.proveAudience ? { ...sent, audience } : sent,
      }))
      await authorizeDevThread(ctx, link.environmentId, link.taskId)
      await currentWriter(prisma, { ...writer, lastRunId: sent.runId }, link, readRoutes)
      if (auth.env.machineId) await interruptPausedDevThreads(prisma, auth.env.machineId,
        linkedDevInterrupt(prisma, mcpSecrets.resolver, connect), ctx.humanAuthorityAdmission)
      return sent
    }
    case 'dev_thread_interrupt': {
      const input = linkArgs.extend({ requestKey: id, retire: z.boolean().optional() }).parse(args)
      const threadId = link.threadId!
      const requestKey = link.id + '/' + input.requestKey
      if (input.retire || coordinated?.kind === 'session') {
        if (!writer) throw new Error('No writer reservation for this session.')
        const retirement = await prisma.$transaction(async tx => {
          if (input.retire) {
            const env = await tx.devEnvironment.findUnique({ where: { id: link.environmentId } })
            const policy = await physicalT3OrganizePolicy(tx, { threadId,
              executorId: auth.env.machineId, registrationId: link.environmentId,
              environmentId: env?.remoteEnvironmentId,
            }, { lock: true, retiringWriterId: writer.id })
            if (policy.holds.length) throw new Error('No access to retire this ticket session.')
          }
          await currentWriter(tx, writer, link, readRoutes, true)
          if (coordinated) await stopCoordination(tx, writer, input.requestKey)
          if (coordinated && !input.retire) await tx.devTicketWriter.update({ where: { id: sessionId },
            data: { checkedAt: null } })
          if (input.retire) await tx.devTicketWriter.update({ where: { id: sessionId }, data: {
            withdrawnAt: new Date(), checkedAt: null,
            ...(!coordinated ? { pendingTurn: null, pendingDigest: null } : {}),
          } })
          if (!input.retire) return null
          return client.interrupt(threadId, requestKey, 5000).then(
            result => ({ result }), (error: unknown) => ({ error }),
          )
        }, { timeout: 9000 })
        // The sweep retries retirement and confirms archival before release.
        if (retirement) {
          if ('error' in retirement) throw retirement.error
          return retirement.result
        }
      }
      return client.interrupt(threadId, requestKey)
    }
    default: throw new Error('Unknown Dev tool.')
  }
}
