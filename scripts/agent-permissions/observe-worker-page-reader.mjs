import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'

// Load after tsx and before the fixture. Only the manual synthetic replay may
// record this probe, and the direct tool calibration has no live run context.
const explicit = process.env.NESSIE_EXPLICIT_HANDOFF === '1' || process.env.NESSIE_EXPLICIT_PROSPECTIVE_PAGES === '1'
const directory = explicit ? process.env.NESSIE_EXPLICIT_EVIDENCE
  : process.env.NESSIE_TRIGGER_RESOURCE_EVIDENCE
const frames = new AsyncLocalStorage()

export function recordResolvedReader({ viewer, disclosureViewer }, context) {
  const frame = frames.getStore()
  if (!frame || frame.context !== context) return
  const actor = context.actorContext
  const subject = actor.actionContext.uoaIdentity?.subject
  frame.resolvedReader = {
    userId: viewer.userId,
    agentId: viewer.agent?.id ?? null,
    teamId: viewer.team?.teamId ?? null,
    baseEntitled: viewer.baseEntitled,
    disclosureKind: disclosureViewer.kind,
    disclosureUserId: disclosureViewer.kind === 'user' ? disclosureViewer.userId : null,
    verifiedReaderUoaSubject: viewer.uoaMembershipVerified && actor.actor.actorType === 'user'
      && actor.actor.actorId === viewer.userId ? subject ?? null : null,
  }
}

export async function observeOpen(original, context, pageId, access, options) {
  const liveRun = context.runContext?.run
  if (liveRun?.id !== context.run.id || !context.toolCallId) return original(context, pageId, access, options)
  const frame = { context, resolvedReader: null }
  const result = await frames.run(frame, () => original(context, pageId, access, options))
  const { actor, actionContext, tenant } = context.actorContext
  appendFileSync(join(directory, 'worker-page-reader.ndjson'), JSON.stringify({
    kind: 'worker-native-page-gate.v1',
    observedAt: new Date().toISOString(),
    runId: liveRun.id,
    threadId: context.run.threadId,
    deliveryId: liveRun.triggerDeliveryId ?? null,
    toolCallId: context.toolCallId,
    requestId: actionContext.requestId,
    pageId,
    organizationId: tenant.organizationId,
    selectedTeamId: tenant.teamId ?? null,
    actor: { type: actor.actorType, id: actor.actorId,
      effectiveUserId: actionContext.effectiveUserId ?? null, uoaSubject: actionContext.uoaIdentity?.subject ?? null },
    resolvedReader: frame.resolvedReader,
    decision: 'refused' in result ? 'deny' : 'allow',
  }) + '\n', { mode: 0o600 })
  return result
}

if (process.env.NESSIE_TRIGGER_RESOURCE_MANUAL === '1' || process.env.NESSIE_TRIGGER_RESOURCE_ATTACHMENT === '1'
  || explicit) {
  if (!directory || globalThis[Symbol.for('nessie.test.loopbackOnly')] !== true) {
    throw new Error('The fixture page reader preload requires a fresh evidence directory and the loopback-only guard.')
  }
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!specifier.endsWith('/knowledge-page-gate.js') && specifier !== './knowledge-access-viewers.js') {
        return nextResolve(specifier, context)
      }
      const resolution = nextResolve(specifier, context)
      const actual = resolution.url
      if (actual.endsWith('/pa-tools/knowledge-page-gate.ts')) {
        return wrap(actual, `
          import { openReadablePage as original } from ${JSON.stringify(actual)}
          import { observeOpen } from ${JSON.stringify(import.meta.url)}
          export const openReadablePage = (...args) => observeOpen(original, ...args)
        `)
      }
      if (context.parentURL?.endsWith('/pa-tools/knowledge-page-gate.ts')
        && actual.endsWith('/pa-tools/knowledge-access-viewers.ts')) {
        return wrap(actual, `
          import { resolveKnowledgeAccessViewers as original } from ${JSON.stringify(actual)}
          import { recordResolvedReader } from ${JSON.stringify(import.meta.url)}
          export async function resolveKnowledgeAccessViewers(context, entitlements) {
            const result = await original(context, entitlements)
            recordResolvedReader(result, context)
            return result
          }
        `)
      }
      return resolution
    },
  })
}

function wrap(actual, implementation) {
  const source = `export * from ${JSON.stringify(actual)}\n${implementation}`
  return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true }
}
