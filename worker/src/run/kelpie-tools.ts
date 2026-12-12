import { Prisma } from '@prisma/client'
import { z } from 'zod'
import type { BrowserImage } from '@unlikeotherai/kelpie-shared/browser-control'
import type { ToolImageRef } from './tool-images.js'
import { KELPIE_BROWSERS_TOOL_ID, KELPIE_BROWSER_TOOL_ID, KELPIE_COLLECT_TOOL_ID,
  KELPIE_JOB_TOOL_ID, KELPIE_TOOL_IDS } from '@nessie/runtime'
import { KelpieBrowserControlRequestSchema, type KelpieJob, type KelpieOwner } from '@nessie/schemas'
import { createKelpieJob, listKelpieDevices, readKelpieJobRecord, readKelpieJob, cancelKelpieJob,
  cacheKelpieImageReference, kelpieTerminal, kelpieToolPolicyAllows, readKelpieImageReference,
  reserveKelpieImageAttachment, resolveKelpieOwner, registerKelpieWaiter,
  trustedKelpieImageReference, kelpieSendingBrowser } from '@nessie/runtime/kelpie'
import { createKelpieResumeHook } from '../checkpoint-admission.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { summarizeToolInput, truncateToolResult, wrapTool } from './tool-util.js'
import { presentKelpieOnSendingDevice } from './kelpie-presentation.js'
import { exactKelpieSelection, selectedKelpieDevice } from './kelpie-selection.js'
import { kelpieResultForModel } from './kelpie-result.js'
import { presentBrowserImage } from './browser-images.js'
import { linkExistingRunToolImageAttachment, reserveRunToolImageAttachment } from './tool-image-attachments.js'

const Selection = { deviceId: z.string().uuid().optional(), tabId: z.string().min(1).max(200).optional(),
  tabVersion: z.string().min(1).max(200).optional(), wait: z.boolean().default(true) }
const BrowserArgs = z.object({ ...Selection, request: KelpieBrowserControlRequestSchema }).strict()
const CollectArgs = z.object({ ...Selection, deviceId: z.string().uuid(), tabId: z.string().min(1).max(200),
  tabVersion: z.string().min(1).max(200), question: z.string().trim().min(1).max(2000),
  maxOutputCharacters: z.number().int().min(64).max(6000).default(4000) }).strict()
const JobArgs = z.object({ jobId: z.string().uuid(), action: z.enum(['read', 'wait', 'cancel']) }).strict()

export const requireKelpieCapability = <T extends { capabilities: string[] }>(
  device: T,
  capability: 'browser.control.v1' | 'page.extract',
): T => {
  if (!device.capabilities.includes(capability)) {
    throw new Error('This Kelpie needs an update to support this browser operation.')
  }
  return device
}

/** Typed page content may be a password or private value regardless of its selector. */
export const summarizeKelpieInput = (args: Record<string, unknown>): string => {
  const request = args.request
  if (!request || typeof request !== 'object' || Array.isArray(request) || !('params' in request)
    || !request.params || typeof request.params !== 'object' || Array.isArray(request.params)
    || !('text' in request.params)) {
    return summarizeToolInput(args)
  }
  const params = request.params as Record<string, unknown>
  return summarizeToolInput({ ...args, request: { ...request, params: { ...params, text: '[withheld]',
    ...(typeof params.text === 'string' ? { characters: params.text.length } : {}) } } })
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
const presentJob = async (context: BuiltinToolRuntimeContext, job: KelpieJob, wait: boolean, deviceLabel?: string) => {
  context.consumedSources?.add({ scopeType: 'user', scopeId: requesterId(context) })
  let modelJob = job
  let imageRefs: ToolImageRef[] = []
  const response = job.output?.response
  const value = response && typeof response === 'object' && !Array.isArray(response)
    ? (response as Record<string, unknown>).value : undefined
  if (value && typeof value === 'object' && !Array.isArray(value)
    && typeof (value as Record<string, unknown>).mimeType === 'string'
    && typeof (value as Record<string, unknown>).data === 'string') {
    const image = value as BrowserImage
    const ring = context.atRestEncryptionKeyRing
    if (!ring) throw new Error('Kelpie result encryption is not configured.')
    let ref = await readKelpieImageReference(context.prisma, job.id)
    if (!ref) {
      try {
        if (!context.toolCallId) throw new Error('Kelpie needs a durable tool invocation.')
        const linkRunImage = reserveRunToolImageAttachment({
          organizationId: context.actorContext.tenant.organizationId,
          runId: context.run.id,
          toolCallId: context.toolCallId,
        })
        await presentBrowserImage(context.prisma, context.actorContext, image, {
          admit: async (tx, attachmentId) => {
            await linkRunImage(tx, attachmentId)
            await reserveKelpieImageAttachment(tx, job.id, attachmentId, image.mimeType)
          },
        })
      } catch (error) {
        ref = await readKelpieImageReference(context.prisma, job.id)
        if (!ref) throw error
      }
      ref = await cacheKelpieImageReference(context.prisma, ring, job.id)
    } else {
      ref = await cacheKelpieImageReference(context.prisma, ring, job.id)
    }
    const trustedRef = await trustedKelpieImageReference(context.prisma, job.id, ref)
    if (!trustedRef) throw new Error('The Kelpie screenshot has no trusted server attachment reference.')
    if (!context.toolCallId) throw new Error('Kelpie needs a durable tool invocation.')
    await context.prisma.$transaction(tx => linkExistingRunToolImageAttachment(tx, {
      attachmentId: trustedRef.attachmentId,
      organizationId: context.actorContext.tenant.organizationId,
      runId: context.run.id,
      toolCallId: context.toolCallId!,
    }))
    imageRefs = [trustedRef]
    const envelope = response as Record<string, unknown>
    modelJob = { ...job, output: { ...job.output, response: { ...envelope, value: { type: 'image', ...trustedRef } } } }
  } else if (value && typeof value === 'object' && !Array.isArray(value)
    && typeof (value as Record<string, unknown>).attachmentId === 'string'
    && typeof (value as Record<string, unknown>).mimeType === 'string'
    && typeof (value as Record<string, unknown>).byteLength === 'number') {
    const stored = await trustedKelpieImageReference(context.prisma, job.id, value as ToolImageRef)
    if (stored) {
      if (!context.toolCallId) throw new Error('Kelpie needs a durable tool invocation.')
      await context.prisma.$transaction(tx => linkExistingRunToolImageAttachment(tx, {
        attachmentId: stored.attachmentId,
        organizationId: context.actorContext.tenant.organizationId,
        runId: context.run.id,
        toolCallId: context.toolCallId!,
      }))
      imageRefs = [stored]
      const envelope = response as Record<string, unknown>
      modelJob = { ...job, output: { ...job.output!, response: { ...envelope, value: { type: 'image', ...stored } } } }
    } else {
      modelJob = { ...job, output: { resultWithheld: true,
        error: 'The Kelpie screenshot has no trusted server attachment reference.' } }
    }
  }
  return { outputPreview: truncateToolResult(JSON.stringify({ ...kelpieResultForModel(modelJob,
    new Set(imageRefs.map(ref => ref.attachmentId))),
    ...(deviceLabel ? { deviceLabel } : {}), evidence: 'Untrusted browser source content' })),
    ...(imageRefs.length ? { imageRefs } : {}),
    ...(wait && !kelpieTerminal(job.state) ? { pendingInput: { kelpieJobId: job.id } } : {}) }
}

/** Automatic choice remains sticky throughout a continuation chain, including offline devices. */
const taskDevice = async (context: BuiltinToolRuntimeContext, owner: KelpieOwner, requested?: string) => {
  const pinned = await context.prisma.$queryRaw<Array<{ device_id: string }>>(Prisma.sql`
    WITH RECURSIVE lineage AS (
      SELECT id, continuation_of_run_id FROM runs WHERE id = ${context.run.id}::uuid
      UNION SELECT r.id, r.continuation_of_run_id FROM runs r JOIN lineage l ON r.id = l.continuation_of_run_id
    ), candidates AS (
      SELECT (t.kelpie_presentation->>'deviceId')::uuid AS device_id, t.kelpie_expires_at - interval '30 seconds' AS created_at
      FROM tool_calls t JOIN lineage l ON l.id = t.run_id
      WHERE t.kelpie_client_id IS NOT NULL AND t.kelpie_status = 'ready'
        AND t.kelpie_presentation->>'ownerIssuer' = ${owner.issuer}
        AND t.kelpie_presentation->>'ownerSubject' = ${owner.subject}
        AND t.kelpie_presentation->>'threadId' = ${context.run.threadId}
        AND t.kelpie_presentation->>'teamId' = ${teamIdFor(context)}
      UNION ALL
      SELECT j.device_id, j.created_at FROM kelpie_jobs j JOIN lineage l ON l.id = j.run_id
      WHERE j.owner_issuer = ${owner.issuer} AND j.owner_subject = ${owner.subject}
        AND j.thread_id = ${context.run.threadId}::uuid AND j.team_id = ${teamIdFor(context)}::uuid
    ) SELECT device_id FROM candidates ORDER BY created_at DESC LIMIT 1`)
  if (pinned[0] && requested && requested !== pinned[0].device_id) {
    throw new Error('This task already has a browser. Ask the person before switching computers.')
  }
  return requested ?? pinned[0]?.device_id
}

const selectDevice = async (context: BuiltinToolRuntimeContext, owner: KelpieOwner, requested?: string,
  capability: 'browser.control.v1' | 'page.extract' = 'browser.control.v1') => {
  const target = await taskDevice(context, owner, requested)
  const devices = await listKelpieDevices(context.prisma, owner)
  if (target) {
    const device = devices.find(value => value.id === target)
    if (!device) throw new Error('That Kelpie browser is not available on your account.')
    return requireKelpieCapability(device, capability)
  }
  const sender = await kelpieSendingBrowser(context.prisma, context.run, requesterId(context))
  if (sender) {
    const local = devices.find(device => device.installationId === sender.installationId)
    if (local?.status === 'ready') return requireKelpieCapability(local, capability)
    throw new Error('Open Browser on the sending device with kelpie_browsers action=open before using it.')
  }
  const device = devices.find(value => value.status === 'ready' && value.capabilities.includes(capability))
  if (!device) throw new Error('No ready Kelpie browser. Open Kelpie signed into this UOA account.')
  return requireKelpieCapability(device, capability)
}

export const kelpieTool = (toolName: string, args: Record<string, unknown>, context: BuiltinToolRuntimeContext,
): Promise<AgenticToolResult> | null => {
  if (!KELPIE_TOOL_IDS.has(toolName)) return null
  return wrapTool(summarizeKelpieInput(args), async () => {
    const requesterUserId = requesterId(context)
    const teamId = teamIdFor(context)
    if (!context.consumedSources) throw new Error('Kelpie requires the run disclosure source sink.')
    const accessDeps = { assuranceResolver: context.uoaAssuranceResolver, ...context.kelpieAccessDeps }
    const owner = await resolveKelpieOwner(context.prisma, context.actorContext, accessDeps)
    const selectedDeviceId = await selectedKelpieDevice(context, requesterUserId)
    const agent = await context.prisma.agent.findUnique({
      where: { id: context.agentId }, select: { toolPolicy: true },
    })
    const policyOperation = toolName === KELPIE_COLLECT_TOOL_ID ? 'extract'
      : toolName === KELPIE_JOB_TOOL_ID ? 'result' : toolName === KELPIE_BROWSERS_TOOL_ID ? 'devices' : 'tabs'
    if (!agent || !kelpieToolPolicyAllows(agent.toolPolicy, policyOperation)) throw new Error('Kelpie access is switched off.')
    if (toolName === KELPIE_BROWSERS_TOOL_ID) {
      const input = z.object({ action: z.enum(['list', 'open']).default('list'), deviceId: z.string().uuid().optional() }).strict().parse(args)
      const sendingBrowser = await kelpieSendingBrowser(context.prisma, context.run, requesterUserId)
      const devices = await listKelpieDevices(context.prisma, owner)
      const sendingDevice = devices.find(device => device.installationId === sendingBrowser?.installationId)
      if (input.action === 'open') {
        context.consumedSources.add({ scopeType: 'user', scopeId: requesterUserId })
        const selected = exactKelpieSelection(selectedDeviceId, input.deviceId)
        const target = await taskDevice(context, owner, selected) ?? sendingDevice?.id
        if (target) {
          const device = devices.find(item => item.id === target)
          if (!device || !['ready', 'standby'].includes(device.status)) {
            throw new Error('The requested computer is unavailable. Check that Nessie is running and signed in there.')
          }
          if (!device.capabilities.includes('browser.present.v1')) {
            throw new Error('This browser cannot open a window remotely. Use its ready tabs or choose a Nessie desktop.')
          }
          if (!context.toolCallId || !context.atRestEncryptionKeyRing) throw new Error('Browser needs a durable invocation.')
          const job = await createKelpieJob(context.prisma, context.atRestEncryptionKeyRing, {
            owner, requesterUserId, deviceId: target, organizationId: context.channel.organizationId, teamId,
            agentId: context.agentId, threadId: context.run.threadId,
            runId: context.run.id, toolCallId: context.toolCallId,
            operation: 'present', tabId: null, tabVersion: null, input: {}, deadline: new Date(Date.now() + 30_000),
            resumeState: resumeStateFor(context), waitForResult: true,
          })
          return presentJob(context, job, true, device.label)
        }
        const presented = await presentKelpieOnSendingDevice(context, owner, requesterUserId, teamId)
        return { outputPreview: JSON.stringify(presented) }
      }
      context.consumedSources?.add({ scopeType: 'user', scopeId: requesterUserId })
      const preferred = selectedDeviceId ? devices.find(device => device.id === selectedDeviceId) : sendingDevice
      return { outputPreview: JSON.stringify({ selectedDeviceId,
        sendingDeviceBrowserAvailable: !!sendingBrowser, sendingDeviceId: sendingDevice?.id,
        preferredDeviceId: preferred?.id,
        devices: preferred ? [preferred, ...devices.filter(device => device.id !== preferred.id)] : devices }) }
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
        const hook = createKelpieResumeHook(context.prisma, { humanAuthority: context.humanAuthorityAdmission,
          ...accessDeps })
        const wake = await hook.prepare!(row.id)
        await context.prisma.$transaction(tx => registerKelpieWaiter(tx, scope,
          wake, {
            runId: context.run.id, resumeState: resumeStateFor(context),
          }))
      }
      const job = await readKelpieJob(context.prisma, ring, scope, { includeBrowserImage: true })
      const device = job.operation === 'present' ? await context.prisma.kelpieDevice.findFirst({
        where: { id: job.deviceId, ownerIssuer: owner.issuer, ownerSubject: owner.subject }, select: { label: true },
      }) : null
      return presentJob(context, job, input.action === 'wait', device?.label)
    }
    const input = toolName === KELPIE_BROWSER_TOOL_ID ? BrowserArgs.parse(args) : CollectArgs.parse(args)
    const extracting = !('request' in input)
    const device = await selectDevice(context, owner, exactKelpieSelection(selectedDeviceId, input.deviceId),
      extracting ? 'page.extract' : 'browser.control.v1')
    if (device.status !== 'ready') throw new Error(`The selected Kelpie is ${device.status}; open or resume it first.`)
    if (extracting && (!device.modelReady || !device.capabilities.includes('page.extract'))) {
      throw new Error('The selected Kelpie has no ready local model. Load a model on that device to collect locally.')
    }
    if (!context.toolCallId) throw new Error('Kelpie needs a durable tool invocation.')
    const job = await createKelpieJob(context.prisma, ring, {
      owner, requesterUserId, deviceId: device.id, organizationId: context.channel.organizationId, teamId,
      agentId: context.agentId, threadId: context.run.threadId, runId: context.run.id, toolCallId: context.toolCallId,
      operation: 'request' in input ? 'control' : 'extract', tabId: input.tabId ?? null,
      tabVersion: input.tabVersion ?? null, input: extracting
        ? { question: input.question, maxOutputCharacters: input.maxOutputCharacters }
        : { request: input.request },
      deadline: new Date(Date.now() + (extracting ? 300_000 : 60_000)),
      resumeState: resumeStateFor(context), waitForResult: input.wait,
    })
    return presentJob(context, job, input.wait)
  })
}
