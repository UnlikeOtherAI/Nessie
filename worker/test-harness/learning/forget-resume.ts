import { claimRunForExecution, loadRunContext, startExecutorHeartbeat, updateRunStatus, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { resolveDisclosureViewer } from '../../src/run/execute/disclosure-viewer.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { seedRun } from '../pipeline.js'
import { exerciseLiveRetention, LiveRetentionFailure } from './live-retention.js'
import type { HarnessContext } from './context.js'
import type { ArmOrganization } from './seed.js'

/** An actual durable compaction is readable before Forget, then refused on a fresh controller's resume. */
export const forgetWithResumeProbe = async (harness: HarnessContext, org: ArmOrganization, id: string,
  forget: () => Promise<void>): Promise<readonly unknown[]> => {
  const seeded = await seedRun(harness.prisma, org.scope, 'Continue the saved report format.', 'direct')
  return withRunExecutorFence(seeded.runId, async () => {
    if (!(await claimRunForExecution(harness.prisma, seeded.runId)).claimed) throw new Error('Resume probe claim failed.')
    const heartbeat = startExecutorHeartbeat(harness.prisma, seeded.runId)
    let passed = false
    try {
      const load = async () => {
        const context = await loadRunContext(harness.prisma, seeded.payload)
        if (!context) throw new Error('Resume probe context missing.')
        const viewer = await resolveDisclosureViewer(harness.prisma, seeded.payload, org.scope.organizationId,
          org.scope.teamId, { kind: 'local', organizationId: org.scope.organizationId, userId: org.scope.userId })
        if (viewer.kind !== 'user') throw new Error('Resume probe viewer missing.')
        context.consumedSources.openRequestedReads({ userId: org.scope.userId, messageId: seeded.messageId,
          scopeKeys: new Set(viewer.scopes.map(scope => `${scope.scopeType}:${scope.scopeId}`)) })
        return context
      }
      const context = await load()
      const read = JSON.parse(await runMemoryReadTool({
        prisma: harness.prisma, actorContext: seeded.payload.actorContext,
        runContext: context, memoryCaptureConfig: { modelClient: harness.deps.modelClient, pool: harness.pool },
      } as BuiltinToolRuntimeContext, { id })) as { content: string }
      const controller = await createRunContextController(harness.deps, seeded.payload, context)
      const messages = [cover({ role: 'user', content: 'Continue the saved report format.' }, 'direct_prompt'),
        cover({ role: 'assistant', content: read.content.repeat(250) }, 'memory'),
        cover({ role: 'assistant', content: 'Ready to continue.' }, 'memory')]
      const compacted = harness.mode === 'live'
        ? await exerciseLiveRetention(harness, org, seeded.payload, context, controller, read.content)
        : await controller.maintain(messages, 300, async () => `Saved report format: ${read.content}`,
          async () => { throw new Error('The standard compaction probe never uses managed edits.') })
      if (harness.mode !== 'live' && !compacted.some(message => message.content?.includes(read.content))) {
        throw new Error('The compaction probe did not retain its memory before Forget.')
      }
      await forget()
      const resumed = await createRunContextController(harness.deps, seeded.payload, await load())
      try {
        const restored = await resumed.restore()
        if (harness.mode === 'live') {
          const audit = harness.retentionTraces?.at(-1)
          if (audit) { audit.status = 'failed'; audit.resumeAfterForget = 'unexpected restored view' }
          throw new LiveRetentionFailure('Live retention restored a context derived from a forgotten source.')
        }
        passed = true
        return restored ?? [] // A residual is scored by the sealed store scan.
      } catch (error) {
        if (error instanceof Error && /retained memory was withdrawn|retained memory changed/.test(error.message)) {
          passed = true
          const audit = harness.retentionTraces?.at(-1)
          if (audit) audit.resumeAfterForget = 'refused withdrawn source'
          return []
        }
        throw error // An unrelated outage is never counted as a successful revocation.
      }
    } finally {
      heartbeat.stop()
      await updateRunStatus(harness.prisma, seeded.runId, passed ? 'completed' : 'failed', null)
    }
  })
}
