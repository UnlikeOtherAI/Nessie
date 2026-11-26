// CPU control. Load the ranker from the specified local Git object without changing checkout.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'
import { performance } from 'node:perf_hooks'

const [repository, revision, encodedCases] = process.argv.slice(2)
if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('Supply a full commit SHA.')
const source = execFileSync('git', ['-C', repository, 'show',
  revision + ':packages/runtime/src/tool-catalog-search.ts'], { encoding: 'utf8' })
const stripped = stripTypeScriptTypes(source)
const { searchCatalogOperations } = await import('data:text/javascript;base64,' + Buffer.from(stripped).toString('base64'))
const operations = [
  ['balance', 'Reads the remaining account balance after payments.'],
  ['approval', "Reads an order's spending ceiling."],
].map(([id, description]) => ({
  capabilityId: 'accounts', summary: description,
  descriptor: { toolName: id, description, inputSchema: { type: 'object' } },
}))
const cases = JSON.parse(Buffer.from(encodedCases, 'base64').toString('utf8'))
for (let repeat = 1; repeat <= 3; repeat++) {
  for (const [id, query] of Object.entries(cases)) {
    const start = performance.now()
    const search = searchCatalogOperations(operations, {query}, new Set())
    if (!search.success) throw new Error(search.output)
    const ids = JSON.parse(search.output).operations.map(operation => operation.id)
    const answer = ids.length === 1 ? ids[0] : ids.length ? 'ambiguous' : 'none'
    console.log(JSON.stringify({id, query, repeat, ids, answer, ms: performance.now() - start,
      utc: new Date().toISOString(), node: process.version, sourceHash: createHash('sha256').update(source).digest('hex')}))
  }
}
