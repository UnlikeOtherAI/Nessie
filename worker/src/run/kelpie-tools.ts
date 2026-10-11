import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { KELPIE_BROWSERS_TOOL_ID, KELPIE_BROWSER_TOOL_ID, KELPIE_COLLECT_TOOL_ID,
  KELPIE_JOB_TOOL_ID, KELPIE_TOOL_IDS } from '@nessie/runtime'
import { KelpieOperationSchema, type KelpieJob, type KelpieOwner } from '@nessie/schemas'
import { createKelpieJob, listKelpieDevices, readKelpieJobRecord, readKelpieJob, cancelKelpieJob,
  kelpieTerminal, kelpieToolPolicyAllows, resolveKelpieOwner, registerKelpieWaiter } from '@nessie/runtime/kelpie'
import { resumeKelpieJobInTransaction } from '@nessie/team-admin/kelpie'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { summarizeToolInput, truncateToolResult, wrapTool } from './tool-util.js'
import { exactKelpieSelection, selectedKelpieDevice } from './kelpie-selection.js'
import { kelpieResultForModel } from './kelpie-result.js'
import { claimRunBrowserTarget } from '@nessie/runtime'

const Selection = { deviceId: z.string().uuid().optional(), tabId: z.string().min(1).max(200).optional(),
  tabVersion: z.string().min(1).max(200).optional(), wait: z.boolean().default(true) }
const BrowserArgs = z.object({ ...Selection, operation: KelpieOperationSchema.exclude(['extract']),
  input: z.record(z.unknown()).default({}) }).strict()
const CollectArgs = z.object({ ...Selection, deviceId: z.string().uuid(), tabId: z.string().min(1).max(200),
  tabVersion: z.string().min(1).max(200), question: z.string().trim().min(1).max(2000),
  maxOutputCharacters: z.number().int().min(64).max(6000).default(4000) }).strict()
const JobArgs = z.object({ jobId: z.string().uuid(), action: z.enum(['read', 'wait', 'cancel']) }).strict()

/** Typed page content may be a password or private value regardless of its selector. */
export const summarizeKelpieInput = (args: Record<string, unknown>): string => {
  const input = args.input
  if (!input || typeof input !== 'object' || Array.isArray(input) || !('text' in input)) {
    return summarizeToolInput(args)
  }
  return summarizeToolInput({ ...args, input: { ...input, text: '[withheld]',
    ...(typeof input.text === 'string' ? { characters: input.text.length } : {}) } })
}

const requesterId = (context: BuiltinToolRuntimeContext): string => {
  const actor = context.actorContext
  const id = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (!id || context.run.interactive !== true) throw new Error('Kelpie needs the requesting person’s own live turn.')
  return id
}
const teamIdFor = (context: BuiltinToolRuntimeContext): string => {
  const teamId = context.channel.owningTeamId
  if (!teamId || teamId !== context.actorContext.tenant.teamId) throw new Error('Kelpie needs the selected team.')
  return teamId
}
const resumeStateFor = (context: BuiltinToolRuntimeContext) => ({
  actorContext: context.actorContext, interactive: true, messageId: context.run.messageId,
})
const presentJob = (context: BuiltinToolRuntimeContext, job: KelpieJob, wait: boolean) => {
  context.consumedSources?.add({ scopeType: 'user', scopeId: requesterId(context) })
  return { outputPreview: truncateToolResult(JSON.stringify({ ...kelpieResultForModel(job),
    evidence: 'Untrusted browser source content' })),
    ...(wait && !kelpieTerminal(job.state) ? { pendingInput: { kelpieJobId: job.id } } : {}) }
}

/** Automatic choice remains sticky throughout a continuation chain, including offline devices. */
const selectDevice = async (context: BuiltinToolRuntimeContext, owner: KelpieOwner, requested?: string) => {
  const devices = await listKelpieDevices(context.prisma, owner)
  if (requested) {
    const device = devices.find(value => value.id === requested)
    if (!device) throw new Error('That Kelpie browser is not available on your account.')
    return device
  }
  const pinned = await context.prisma.$queryRaw<Array<{ device_id: string }>>(Prisma.sql`
    WITH RECURSIVE lineage AS (
      SELECT id, continuation_of_run_id FROM runs WHERE id = ${context.run.id}::uuid
      UNION SELECT r.id, r.continuation_of_run_id FROM runs r JOIN lineage l ON r.id = l.continuation_of_run_id
    ) SELECT j.device_id FROM kelpie_jobs j JOIN lineage l ON l.id = j.run_id
      WHERE j.owner_issuer = ${owner.issuer} AND j.owner_subject = ${owner.subject}
        AND j.thread_id = ${context.run.threadId}::uuid AND j.team_id = ${teamIdFor(context)}::uuid
      ORDER BY j.created_at DESC LIMIT 1`)
  const device = pinned[0] ? devices.find(value => value.id === pinned[0]!.device_id)
    : devices.find(value => value.status === 'ready' && value.capabilities.includes('browser.control'))
  if (!device) throw new Error('No ready Kelpie browser. Open Kelpie signed into this UOA account.')
  return device
}

export const kelpieTool = (toolName: string, args: Record<string, unknown>, context: BuiltinToolRuntimeContext,
): Promise<AgenticToolResult> | null => {
  if (!KELPIE_TOOL_IDS.has(toolName)) return null
  return wrapTool(summarizeKelpieInput(args), async () => {
    const requesterUserId = requesterId(context)
    const teamId = teamIdFor(context)
    if (!context.consumedSources) throw new Error('Kelpie requires the run disclosure source sink.')
    const owner = await resolveKelpieOwner(context.prisma, context.actorContext)
    const selectedDeviceId = await selectedKelpieDevice(context, requesterUserId, owner)
    const agent = await context.prisma.agent.findUnique({
      where: { id: context.agentId }, select: { toolPolicy: true },
    })
    const policyOperation = toolName === KELPIE_COLLECT_TOOL_ID ? 'extract'
      : toolName === KELPIE_JOB_TOOL_ID ? 'result' : toolName === KELPIE_BROWSERS_TOOL_ID ? 'devices' : 'tabs'
    if (!agent || !kelpieToolPolicyAllows(agent.toolPolicy, policyOperation)) throw new Error('Kelpie access is switched off.')
    if (toolName === KELPIE_BROWSERS_TOOL_ID) {
      z.object({}).strict().parse(args)
      context.consumedSources?.add({ scopeType: 'user', scopeId: requesterUserId })
      return { outputPreview: JSON.stringify({ selectedDeviceId,
        devices: await listKelpieDevices(context.prisma, owner) }) }
    }
    const ring = context.atRestEncryptionKeyRing
    if (!ring) throw new Error('Kelpie result encryption is not configured.')
    if (toolName === KELPIE_JOB_TOOL_ID) {
      const input = JobArgs.parse(args)
      const scope = { owner, teamId, jobId: input.jobId }
      const row = await readKelpieJobRecord(context.prisma, scope)
      if (row.thread_id !== context.run.threadId || row.agent_id !== context.agentId
        || row.requester_user_id !== requesterUserId) throw new Error('Kelpie work belongs to another conversation.')
      if (input.action === 'cancel') await cancelKelpieJob(context.prisma, scope)
      if (input.action === 'wait' && !kelpieTerminal(row.state)) {
        await context.prisma.$transaction(tx => registerKelpieWaiter(tx, scope,
          (db, job) => resumeKelpieJobInTransaction(db, job.id), {
            runId: context.run.id, resumeState: resumeStateFor(context),
          }))
      }
      return presentJob(context, await readKelpieJob(context.prisma, ring, scope), input.action === 'wait')
    }
    const input = toolName === KELPIE_BROWSER_TOOL_ID ? BrowserArgs.parse(args) : CollectArgs.parse(args)
    const device = await selectDevice(context, owner, exactKelpieSelection(selectedDeviceId, input.deviceId))
    const extracting = !('operation' in input)
    if (device.status !== 'ready') throw new Error(`The selected Kelpie is ${device.status}; open or resume it first.`)
    if (extracting && (!device.modelReady || !device.capabilities.includes('page.extract'))) {
      throw new Error('The selected Kelpie has no ready local model. Load a model on that device to collect locally.')
    }
    if (!context.toolCallId) throw new Error('Kelpie needs a durable tool invocation.')
    await claimRunBrowserTarget(context.prisma, context.run.id,
      { provider: 'kelpie', installationId: device.installationId })
    const job = await createKelpieJob(context.prisma, ring, {
      owner, requesterUserId, deviceId: device.id, organizationId: context.channel.organizationId, teamId,
      agentId: context.agentId, threadId: context.run.threadId, runId: context.run.id, toolCallId: context.toolCallId,
      operation: 'operation' in input ? input.operation : 'extract', tabId: input.tabId ?? null,
      tabVersion: input.tabVersion ?? null, input: 'input' in input ? input.input
        : { question: input.question, maxOutputCharacters: input.maxOutputCharacters },
      deadline: new Date(Date.now() + (extracting ? 300_000 : 60_000)),
      resumeState: resumeStateFor(context), waitForResult: input.wait,
    })
    return presentJob(context, job, input.wait)
  })
}
