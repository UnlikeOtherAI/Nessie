import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'

const directory = process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DIR
if (!directory || process.env.NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER !== '1' ||
    globalThis[Symbol.for('nessie.test.loopbackOnly')] !== true) {
  throw new Error('Bulk native observation requires the inherited guard and separate observer directory')
}
const frames = new AsyncLocalStorage()
const digest = value => createHash('sha256').update(value).digest('hex')
const write = row => appendFileSync(join(directory, 'bulk-native-resource.ndjson'), JSON.stringify(row) + '\n', { mode: 0o600 })

export function recordKnowledgeReader(context, value) {
  const frame = frames.getStore()
  if (frame?.context !== context) return
  frame.reader = { userId: value.viewer.userId, teamId: value.viewer.team?.teamId ?? null,
    disclosureKind: value.disclosureViewer.kind,
    disclosureUserId: value.disclosureViewer.kind === 'user' ? value.disclosureViewer.userId : null,
    baseEntitled: value.viewer.baseEntitled }
}

export function recordHistoryReader(context, value) {
  const frame = frames.getStore()
  if (frame?.context !== context) return
  frame.reader = { userId: value.userId, teamId: value.teamId, organizationId: value.organizationId }
}

export async function observeNativeResource(name, original, context, input, ...args) {
  const run = context.runContext?.run
  if (!run || run.id !== context.run.id || !context.toolCallId) return original(context, input, ...args)
  const auth = context.actorContext
  const frame = { context, reader: null }
  const record = { recordedAt: new Date().toISOString(), operation: name, runId: run.id,
    threadId: context.run.threadId, deliveryId: run.triggerDeliveryId ?? null, toolCallId: context.toolCallId,
    requestId: auth.actionContext.requestId, organizationId: auth.tenant.organizationId,
    teamId: auth.tenant.teamId ?? null, actorType: auth.actor.actorType, actorId: auth.actor.actorId,
    effectiveUserId: auth.actionContext.effectiveUserId ?? null,
    target: { pageId: input.pageId, versionId: input.versionId, spaceId: input.spaceId,
      historyThreadId: input.threadId, querySha256: typeof input.query === 'string' ? digest(input.query) : undefined } }
  try {
    const result = await frames.run(frame, () => original(context, input, ...args))
    write({ ...record, completedAt: new Date().toISOString(), reader: frame.reader, returned: true,
      outputSha256: typeof result.outputPreview === 'string' ? digest(result.outputPreview) : null,
      discovery: result.knowledgeDiscovery ?? null })
    return result
  } catch (error) {
    write({ ...record, completedAt: new Date().toISOString(), reader: frame.reader, returned: false,
      errorSha256: digest(String(error instanceof Error ? error.message : error)) })
    throw error
  }
}

const wrapper = (actual, code) => ({
  url: 'data:text/javascript,' + encodeURIComponent('export * from ' + JSON.stringify(actual) + '\n' + code),
  shortCircuit: true,
})
const toolExports = (actual, names) => wrapper(actual, names.map(name =>
  'import { ' + name + ' as original_' + name + ' } from ' + JSON.stringify(actual) + '\n' +
  'export function ' + name + '(...args) { return observeNativeResource(' + JSON.stringify(name) +
  ', original_' + name + ', ...args) }').join('\n') + '\nimport { observeNativeResource } from ' + JSON.stringify(import.meta.url))

registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context)
    if (specifier.startsWith('file:') || specifier.startsWith('data:')) return resolved
    const actual = resolved.url
    if (actual.endsWith('/worker/src/run/pa-tools/knowledge.ts')) {
      return toolExports(actual, ['runKbPageReadTool', 'runKbListTool', 'runKbSearchTool'])
    }
    if (actual.endsWith('/worker/src/run/pa-tools/message-history.ts')) {
      return toolExports(actual, ['runMessageHistoryTool'])
    }
    if ((context.parentURL?.endsWith('/worker/src/run/pa-tools/knowledge.ts')
        || context.parentURL?.endsWith('/worker/src/run/pa-tools/knowledge-page-gate.ts'))
        && actual.endsWith('/worker/src/run/pa-tools/knowledge-access-viewers.ts')) {
      return wrapper(actual, `
        import { resolveKnowledgeAccessViewers as original } from ${JSON.stringify(actual)}
        import { recordKnowledgeReader } from ${JSON.stringify(import.meta.url)}
        export async function resolveKnowledgeAccessViewers(context, entitlements) {
          const reader = await original(context, entitlements)
          recordKnowledgeReader(context, reader)
          return reader
        }
      `)
    }
    if (context.parentURL?.endsWith('/worker/src/run/pa-tools/message-history.ts')
        && actual.endsWith('/worker/src/run/pa-tools/access.ts')) {
      return wrapper(actual, `
        import { resolveActingMember as original } from ${JSON.stringify(actual)}
        import { recordHistoryReader } from ${JSON.stringify(import.meta.url)}
        export async function resolveActingMember(context) {
          const reader = await original(context)
          recordHistoryReader(context, reader)
          return reader
        }
      `)
    }
    return resolved
  },
})
