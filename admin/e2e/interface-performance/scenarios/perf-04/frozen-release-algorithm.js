import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const revision = '95fa0a3860ed4042a13acb3bb8db8541eb920fee'
const sources = [
  ['published-page-projection', 'db49f12b656e226508ce0724e0e0b01be19efca0'],
  ['project-body-projection', 'd4f07533017ab1b659475f91d1aa6956f8bdc17e'],
  ['native-provider', '275784d044a61c611fb8c7cc62684f4d61fa3bf7'],
  ['readable-page', '05c1ed0ee4a13474662b1fee51edb025b0476fba'],
]

/** Frozen query/projection algorithms; canonical authority imports stay current. */
export const loadFrozenReleaseAlgorithm = async () => {
  const modules = new Map()
  const provenance = []
  for (const [name, expectedBlob] of sources) {
    const sourcePath = `packages/knowledge/src/${name}.ts`
    const sourceUrl = new URL(`../../../../../${sourcePath}`, import.meta.url)
    const require = createRequire(sourceUrl)
    const gitBlob = execFileSync('git', ['rev-parse', `${revision}:${sourcePath}`], { encoding: 'utf8' }).trim()
    assert.equal(gitBlob, expectedBlob)
    const source = execFileSync('git', ['show', `${revision}:${sourcePath}`], { encoding: 'utf8' })
    const executable = stripTypeScriptTypes(source, { mode: 'strip' }).replace(
      /from\s+(['"])([^'"]+)\1/g,
      (_match, _quote, specifier) => {
        const target = specifier.startsWith('.')
          ? new URL(specifier.replace(/\.js$/, '.ts'), sourceUrl).href
          : specifier.startsWith('node:') ? specifier : pathToFileURL(require.resolve(specifier)).href
        return `from ${JSON.stringify(modules.get(target)?.url ?? target)}`
      },
    )
    const url = `data:text/javascript;base64,${Buffer.from(executable).toString('base64')}`
    modules.set(sourceUrl.href, { url, namespace: await import(url) })
    provenance.push({ sourcePath, gitBlob, sourceSha256: createHash('sha256').update(source).digest('hex') })
  }
  const get = name => modules.get(new URL(`../../../../../packages/knowledge/src/${name}.ts`, import.meta.url).href)
    .namespace
  return { createProvider: get('native-provider').createNativeKnowledgeProvider,
    readable: get('readable-page').readableKnowledgePage,
    provenance: { revision, sources: provenance,
      proof: 'frozen-95fa-provider-readable-page-and-release-projection-with-current-canonical-authority-imports',
      limitations: ['Not a frozen full module graph, product build, HTTP run or historical authority comparison.',
        `Current mapper/enrichment/provider leaves resolve from ${fileURLToPath(new URL('../../../../../', import.meta.url))}`] } }
}
