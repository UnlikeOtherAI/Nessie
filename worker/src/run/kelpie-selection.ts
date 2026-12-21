import { findLiveSessionsForRun } from '@nessie/browser-cloud'
import { executorHeartbeatCutoff, executorLocalMcpObservationIsFresh } from '@nessie/db'
import { Prisma } from '@prisma/client'
import { kelpieToolPolicyAllows, listKelpieDevices, kelpieBrowserFromMessage, resolveKelpieOwner,
  kelpieJobView, openKelpie, readKelpieJobRecord } from '@nessie/runtime/kelpie'
import { ExecutorLocalMcpReportSchema, PERSON_MESSAGE_AUTHORSHIP, type KelpieAccountDevice, type KelpieOwner } from '@nessie/schemas'
import { z } from 'zod'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { presentationRecordId } from './kelpie-presentation.js'

/** Only the triggering person's server-stamped composer choice can pin a device. */
const browserMessage = async (context: BuiltinToolRuntimeContext, requesterUserId: string) => {
  if (!context.run.messageId) return { sender: null, selected: undefined }
  const message = await context.prisma.message.findFirst({ where: {
    id: context.run.messageId, threadId: context.run.threadId, userId: requesterUserId,
    role: 'user', deletedAt: null,
  }, select: { metadata: true } })
  const metadata = message?.metadata
  const sender = kelpieBrowserFromMessage(metadata)
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
    || metadata.authorship !== PERSON_MESSAGE_AUTHORSHIP || metadata.kelpieDeviceId === undefined) {
    return { sender, selected: undefined }
  }
  const deviceId = z.string().uuid().safeParse(metadata.kelpieDeviceId)
  if (!deviceId.success) throw new Error('The selected Kelpie browser is invalid; choose it again.')
  return { sender, selected: deviceId.data.toLowerCase() }
}

export const selectedKelpieDevice = async (context: BuiltinToolRuntimeContext, requesterUserId: string) =>
  (await browserMessage(context, requesterUserId)).selected

export const exactKelpieSelection = (
  selected: string | undefined, requested: string | undefined,
): string | undefined => {
  if (selected && requested && selected !== requested) {
    throw new Error('This message selected a different Kelpie browser. Keep the selected device or ask for a new choice.')
  }
  return selected ?? requested
}

export const requesterId = (context: BuiltinToolRuntimeContext): string => {
  const actor = context.actorContext
  const id = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (!id || context.run.interactive !== true) throw new Error('Kelpie needs the requesting person’s own live turn.')
  return id
}
export const teamIdFor = (context: BuiltinToolRuntimeContext): string => {
  const teamId = context.channel.owningTeamId
  if (!teamId || teamId !== context.actorContext.tenant.teamId) throw new Error('Kelpie needs the selected team.')
  return teamId
}

const lineage = (runId: string) => Prisma.sql`WITH RECURSIVE lineage AS (
      SELECT id, continuation_of_run_id FROM runs WHERE id = ${runId}::uuid
      UNION SELECT r.id, r.continuation_of_run_id FROM runs r JOIN lineage l ON r.id = l.continuation_of_run_id
    )`

/** The only secondary tab we can observe is the one this task just created. */
export const requireResearchTab = async (context: BuiltinToolRuntimeContext, owner: KelpieOwner, deviceId: string,
  input: { researchJobId?: string; tabId?: string; tabVersion?: string }) => {
  const ring = context.atRestEncryptionKeyRing
  if (!ring || !input.researchJobId || !input.tabId || !input.tabVersion) {
    throw new Error('Include the tabs.new researchJobId and both returned tab pins for this read.')
  }
  const row = await readKelpieJobRecord(context.prisma, {
    owner, teamId: teamIdFor(context), jobId: input.researchJobId,
  })
  const invalid = new Error('This research tab is unavailable or has changed.')
  if (row.thread_id !== context.run.threadId || row.agent_id !== context.agentId || row.device_id !== deviceId
    || row.requester_user_id !== requesterId(context) || row.operation !== 'control' || row.state !== 'completed') throw invalid
  const runs = await context.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    ${lineage(context.run.id)} SELECT id FROM lineage WHERE id = ${row.run_id}::uuid`)
  if (!runs.length || openKelpie<{ request: { method: string } }>(ring, row.input_ciphertext).request.method !== 'tabs.new') {
    throw invalid
  }
  const pin = z.object({ tabId: z.string(), tabVersion: z.string() }).safeParse(kelpieJobView(ring, row).output?.tab)
  if (!pin.success || pin.data.tabId !== input.tabId || pin.data.tabVersion !== input.tabVersion) throw invalid
}

/** Automatic choice remains sticky throughout a continuation chain, including offline devices. */
const taskDevice = async (context: BuiltinToolRuntimeContext, owner: KelpieOwner, teamId: string) => {
  const [history] = await context.prisma.$queryRaw<Array<{
    device_id: string | null; failed: boolean; replay: boolean
  }>>(Prisma.sql`
    ${lineage(context.run.id)}, presentations AS (
      SELECT p.device_id, p.expires_at, p.status, p.tool_call_id
      FROM kelpie_presentations p JOIN lineage l ON l.id = p.run_id
      WHERE p.owner_issuer = ${owner.issuer} AND p.owner_subject = ${owner.subject}
        AND p.requester_user_id = ${requesterId(context)}::uuid
        AND p.thread_id = ${context.run.threadId}::uuid AND p.team_id = ${teamId}::uuid
    ), candidates AS (
      SELECT device_id, expires_at - interval '30 seconds' AS created_at FROM presentations WHERE status = 'ready'
      UNION ALL
      SELECT j.device_id, j.created_at FROM kelpie_jobs j JOIN lineage l ON l.id = j.run_id
      WHERE j.owner_issuer = ${owner.issuer} AND j.owner_subject = ${owner.subject}
        AND j.requester_user_id = ${requesterId(context)}::uuid
        AND j.thread_id = ${context.run.threadId}::uuid AND j.team_id = ${teamId}::uuid
    ) SELECT (SELECT device_id FROM candidates ORDER BY created_at, device_id LIMIT 1) AS device_id,
      EXISTS (SELECT 1 FROM presentations WHERE status = 'failed' OR (status = 'pending' AND expires_at <= now())) AS failed,
      EXISTS (SELECT 1 FROM presentations WHERE tool_call_id = ${context.toolCallId
        ? presentationRecordId(context.run.id, context.toolCallId) : null}::uuid) AS replay`)
  return { pinned: history?.device_id ?? undefined, failed: history?.failed, replay: history?.replay }
}

// The gateway accepts presentation only from verified embedded macOS/Windows hosts.
// A ready standalone browser is never an automatic candidate, even on the same host.
export const embeddedDesktop = (device: KelpieAccountDevice): boolean =>
  (device.platform === 'macos' || device.platform === 'windows')
  && device.capabilities.includes('browser.present.v1') && device.capabilities.includes('browser.control.v1')

export const usableDesktop = (device: KelpieAccountDevice): boolean =>
  embeddedDesktop(device) && (device.status === 'ready' || device.status === 'standby')

type Route = { kind: 'device'; device: KelpieAccountDevice }
  | { kind: 'native' | 'cloud' | 'unavailable' }

export const chooseBrowser = (devices: KelpieAccountDevice[], sender: { installationId?: string } | null,
  selected?: string, pinned?: string, requested?: string, independent = false): Route => {
  const target = exactKelpieSelection(selected, requested?.toLowerCase())
  if (independent && (!requested || !pinned || selected || target === pinned)) {
    throw new Error('Independent reads need a second desktop after the primary browser opens, without a picker selection.')
  }
  if (pinned && target && pinned !== target && !independent) {
    throw new Error('This task already has a browser. Ask the person before switching computers.')
  }
  if (target || pinned) {
    const device = devices.find(value => value.id === (target ?? pinned))
    if (!device || (independent && !usableDesktop(device))) return { kind: 'unavailable' }
    return { kind: 'device', device }
  }
  if (sender) {
    const local = devices.find(device => device.installationId === sender.installationId && embeddedDesktop(device))
    if (local && usableDesktop(local)) return { kind: 'device', device: local }
    // A foreground phone or a desktop still connecting can present through its sending document.
    if (!sender.installationId || !local) return { kind: 'native' }
  }
  // Stable tie break: heartbeat timing must never decide which screen lights up.
  const [desktop] = devices.filter(usableDesktop).sort((a, b) =>
    Number(b.status === 'ready') - Number(a.status === 'ready') || a.id.localeCompare(b.id))
  return desktop ? { kind: 'device', device: desktop } : { kind: 'cloud' }
}

// Only consider the reviewed local program on a private Computer whose two
// operations are already available in this run. Normal dispatch rechecks its lease.
export const personalBrowserComputer = async (context: BuiltinToolRuntimeContext, person: string) => {
  const ids = context.devCodingToolset?.kelpieComputerIds
  if (!ids?.length) return
  const now = new Date()
  const cutoff = executorHeartbeatCutoff(now)
  const computers = await context.prisma.executor.findMany({
    where: { id: { in: ids }, organizationId: context.channel.organizationId,
      scopeKind: 'private', pairingOwnerUserId: person, status: 'online', ownerPausedAt: null, removedAt: null,
      lastSeenAt: { gte: cutoff }, localMcpObservedAt: { gte: cutoff } },
    select: { id: true, localMcp: true }, orderBy: { id: 'asc' },
  })
  for (const computer of computers) {
    const report = ExecutorLocalMcpReportSchema.safeParse(computer.localMcp)
    if (report.success && report.data.some(app => app.server === 'kelpie' && app.available
      && executorLocalMcpObservationIsFresh(Date.parse(app.observedAt), now))) {
      return { kind: 'computer' as const, ...(context.devCodingToolset?.machines ? { executorId: computer.id } : {}) }
    }
  }
}

export const resolveBrowserRoute = async (context: BuiltinToolRuntimeContext, owner: KelpieOwner,
  requested?: string, independent = false, message?: Awaited<ReturnType<typeof browserMessage>>) => {
  const person = requesterId(context)
  const teamId = teamIdFor(context)
  const [{ sender, selected }, devices, { pinned, failed, replay }] = await Promise.all([
    message ?? browserMessage(context, person),
    listKelpieDevices(context.prisma, owner),
    taskDevice(context, owner, teamId),
  ])
  const route = replay && !requested && !independent && !selected
    ? { kind: 'native' as const }
    : chooseBrowser(devices, failed ? null : sender, selected, pinned, requested, independent)
  const computer = route.kind === 'cloud' ? await personalBrowserComputer(context, person) : undefined
  return { route: computer ?? route, devices, sender, selected, pinned }
}

// Never dispatch a private tool under a cloud grant. The normal tool path checks
// its own live grant, team and disclosure policy on the following invocation.
export const preferPersonalBrowser = async (context: BuiltinToolRuntimeContext): Promise<boolean> => {
  if (!context.run.interactive || !context.run.messageId
    || context.actorContext.actionContext.agentCredentialId) return false
  if (context.actorContext.actor.actorType !== 'user' && !context.actorContext.actionContext.effectiveUserId) return false
  const allowed = context.resolvedBuiltinToolIds
  const person = requesterId(context)
  const message = await browserMessage(context, person)
  if (message.selected) return true
  if (allowed && (!allowed.has('kelpie_browsers') || !allowed.has('kelpie_browser'))) return false
  if (!context.actorContext.actionContext.uoaIdentity || !context.channel.owningTeamId) return false
  const agent = await context.prisma.agent.findUnique({
    where: { id: context.agentId }, select: { toolPolicy: true },
  })
  if (!agent || !kelpieToolPolicyAllows(agent.toolPolicy, 'devices')
    || !kelpieToolPolicyAllows(agent.toolPolicy, 'control')) return false
  const owner = await resolveKelpieOwner(context.prisma, context.actorContext,
    { assuranceResolver: context.uoaAssuranceResolver, ...context.kelpieAccessDeps })
  const { route } = await resolveBrowserRoute(context, owner, undefined, false, message)
  if (route.kind === 'cloud') return false
  // Continue a cloud session this run already opened, even if a desktop has since come online.
  if ((await findLiveSessionsForRun(context.prisma, context.run.id)).length) return false
  context.consumedSources?.add({ scopeType: 'user', scopeId: person })
  return true
}
