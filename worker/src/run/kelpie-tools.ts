import { z } from 'zod'
import type { BrowserImage } from '@unlikeotherai/kelpie-shared/browser-control'
import type { ToolImageRef } from './tool-images.js'
import { KELPIE_BROWSERS_TOOL_ID, KELPIE_BROWSER_TOOL_ID, KELPIE_COLLECT_TOOL_ID,
  KELPIE_JOB_TOOL_ID, KELPIE_TOOL_IDS } from '@nessie/runtime'
import { KelpieBrowserControlRequestSchema, type KelpieJob } from '@nessie/schemas'
import { createKelpieJob, readKelpieJobRecord, readKelpieJob, cancelKelpieJob,
  cacheKelpieImageReference, kelpieTerminal, kelpieToolPolicyAllows, readKelpieImageReference,
  reserveKelpieImageAttachment, resolveKelpieOwner, registerKelpieWaiter,
  trustedKelpieImageReference } from '@nessie/runtime/kelpie'
import { createKelpieResumeHook } from '../checkpoint-admission.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { summarizeToolInput, truncateToolResult, wrapTool } from './tool-util.js'
import { presentKelpieOnSendingDevice } from './kelpie-presentation.js'
import { requesterId, requireResearchTab, resolveBrowserRoute, teamIdFor } from './kelpie-selection.js'
import { kelpieResultForModel } from './kelpie-result.js'
import { presentBrowserImage } from './browser-images.js'
import { linkExistingRunToolImageAttachment, reserveRunToolImageAttachment } from './tool-image-attachments.js'

const Selection = { deviceId: z.string().uuid().optional(), tabId: z.string().min(1).max(200).optional(),
  tabVersion: z.string().min(1).max(200).optional(), wait: z.boolean().default(true) }
const BrowserArgs = z.object({ ...Selection, independent: z.boolean().optional(),
  researchJobId: z.string().uuid().optional(), request: KelpieBrowserControlRequestSchema }).strict()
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

export const kelpieTool = (toolName: string, args: Record<string, unknown>, context: BuiltinToolRuntimeContext,
): Promise<AgenticToolResult> | null => {
  if (!KELPIE_TOOL_IDS.has(toolName)) return null
  let toolCallRecordId: string | undefined
  return wrapTool(summarizeKelpieInput(args), async () => {
    const requesterUserId = requesterId(context)
    const teamId = teamIdFor(context)
    if (!context.consumedSources) throw new Error('Kelpie requires the run disclosure source sink.')
    const accessDeps = { assuranceResolver: context.uoaAssuranceResolver, ...context.kelpieAccessDeps }
    const owner = await resolveKelpieOwner(context.prisma, context.actorContext, accessDeps)
    const agent = await context.prisma.agent.findUnique({
      where: { id: context.agentId }, select: { toolPolicy: true },
    })
    const policyOperation = toolName === KELPIE_COLLECT_TOOL_ID ? 'extract'
      : toolName === KELPIE_JOB_TOOL_ID ? 'result' : toolName === KELPIE_BROWSERS_TOOL_ID ? 'devices' : 'tabs'
    if (!agent || !kelpieToolPolicyAllows(agent.toolPolicy, policyOperation)) throw new Error('Kelpie access is switched off.')
    if (toolName === KELPIE_BROWSERS_TOOL_ID) {
      const input = z.object({ action: z.enum(['list', 'open']).default('list'),
        deviceId: z.string().uuid().optional(), independent: z.boolean().optional() }).strict().parse(args)
      context.consumedSources.add({ scopeType: 'user', scopeId: requesterUserId })
      const { route, devices, sender, selected, pinned } = await resolveBrowserRoute(context, owner,
        input.action === 'open' ? input.deviceId : undefined, input.independent)
      const preferred = route.kind === 'device' ? route.device : undefined
      if (input.action === 'open') {
        if (route.kind === 'computer') {
          return { outputPreview: JSON.stringify({ target: 'computer', opened: false, executorId: route.executorId,
            next: 'Use executor_mcp_tools then executor_mcp_call with server kelpie on this private Nessie Computer. '
              + 'Include executorId from this result when supplied.' }) }
        }
        if (route.kind === 'cloud') {
          return { outputPreview: JSON.stringify({ target: 'cloud', opened: false,
            next: 'No signed-in Nessie desktop is available. Use browser_open with the URL if granted.' }) }
        }
        if (route.kind === 'unavailable') throw new Error('The requested computer is unavailable.')
        if (route.kind === 'device') {
          const device = route.device
          if (!['ready', 'standby'].includes(device.status)) {
            throw new Error('The requested computer is unavailable. Check that Nessie is running and signed in there.')
          }
          if (!device.capabilities.includes('browser.present.v1')) {
            if (device.status === 'ready' && device.capabilities.includes('browser.control.v1')) {
              return { outputPreview: JSON.stringify({ deviceId: device.id, deviceLabel: device.label, status: 'ready' }) }
            }
            throw new Error('This browser cannot open a window remotely. Choose a Nessie desktop.')
          }
          if (!context.toolCallId || !context.atRestEncryptionKeyRing) throw new Error('Browser needs a durable invocation.')
          const job = await createKelpieJob(context.prisma, context.atRestEncryptionKeyRing, {
            owner, requesterUserId, deviceId: device.id, organizationId: context.channel.organizationId, teamId,
            agentId: context.agentId, threadId: context.run.threadId,
            runId: context.run.id, toolCallId: context.toolCallId,
            operation: 'present', tabId: null, tabVersion: null, input: {}, deadline: new Date(Date.now() + 30_000),
            resumeState: resumeStateFor(context), waitForResult: true,
          })
          return presentJob(context, job, true, device.label)
        }
        const presented = await presentKelpieOnSendingDevice(context, owner, requesterUserId, teamId,
          id => { toolCallRecordId = id })
        return { outputPreview: JSON.stringify(presented) }
      }
      return { outputPreview: JSON.stringify({ selectedDeviceId: selected, pinnedDeviceId: pinned,
        sendingDeviceBrowserAvailable: !!sender,
        sendingDeviceId: devices.find(device => device.installationId === sender?.installationId)?.id,
        preferredDeviceId: preferred?.id, target: route.kind,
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
    const independent = 'request' in input && input.independent === true
    if (independent && 'request' in input && !['tabs.new', 'tab.snapshot', 'tab.screenshot'].includes(input.request.method)) {
      throw new Error('A second desktop can only open a new research tab or observe it.')
    }
    const { route } = await resolveBrowserRoute(context, owner, input.deviceId, independent)
    if (route.kind === 'native') throw new Error('Use kelpie_browsers action=open on this device first.')
    if (route.kind === 'computer') throw new Error('Use kelpie_browsers action=open to identify the private Nessie Computer.')
    if (route.kind === 'cloud') throw new Error('No Nessie desktop is available. Use browser_open if granted.')
    if (route.kind !== 'device') throw new Error('The requested browser is unavailable.')
    const device = requireKelpieCapability(route.device, extracting ? 'page.extract' : 'browser.control.v1')
    if (independent && 'request' in input) {
      if (input.request.method === 'tabs.new') {
        const url = new URL(input.request.params.url ?? '')
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
          throw new Error('Supply a public web URL for a research tab.')
        }
      } else await requireResearchTab(context, owner, device.id, input)
    }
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
  }).then(result => toolCallRecordId ? { ...result, toolCallRecordId } : result)
}
