import { appendFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'

const output = process.env.SPACE_SEARCH_OUTPUT
if (!output || !globalThis[Symbol.for('nessie.test.loopbackOnly')]) throw new Error('Missing fixture isolation')
const authorized = new WeakMap()
const log = row => appendFileSync(join(output, 'observations.ndjson'), JSON.stringify(row) + '\n')

// Join the successful publication check to the actual writer in the same transaction.
// The harness separately checks the row after commit by its run idempotency key.
export function recordGate(tx, receipt, viewer) {
  authorized.set(tx, { viewer, basis: receipt.basis })
}
export function recordWrite(tx, context, row) {
  log({ kind: 'write', runId: context.run.id, messageId: row.id, ...authorized.get(tx) })
}
export function recordSearch(viewer) {
  log({ kind: 'search', requestId: viewer.sourceActor.actionContext.requestId,
    userId: viewer.userId, teamId: viewer.teamId, actorId: viewer.sourceActor.actor.actorId })
}

const probes = [
  ['completion.ts', './exact-space-publication.js', 'authorizeExactSpacePublication', 'recordGate(...args)'],
  ['completion.ts', './agent-message.js', 'createAgentMessage', 'recordWrite(args[0], args[1], result)'],
  ['message-search.ts', './message-search-basis.js', 'personMessageBasisAdmission', 'recordSearch(args[1])'],
]
registerHooks({
  resolve(specifier, context, next) {
    const probe = probes.find(([parent, target]) => context.parentURL?.endsWith('/' + parent) && specifier === target)
    const resolution = next(specifier, context)
    if (!probe) return resolution
    const [, , name, call] = probe
    const source = `export * from ${JSON.stringify(resolution.url)}
      import { ${name} as original } from ${JSON.stringify(resolution.url)}
      import { recordGate, recordWrite, recordSearch } from ${JSON.stringify(import.meta.url)}
      export async function ${name}(...args) {
        const result = await original(...args)
        ${call}
        return result
      }`
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
  },
})
