/**
 * Takes the parts of T3 Code named in `upstream/entry.ts` out of a T3 checkout, as one module:
 *
 *   node scripts/extract.mjs <path to a t3code checkout>
 *
 * The checkout decides the version; `upstream/source.json` records it. Schema and translation packages are replaced
 * by `stand-ins.ts`, so nothing but T3's own feed rules comes along.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { messagesIn } from './messages.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const upstream = join(here, '../upstream')
const checkout = process.argv[2] && resolve(process.argv[2])
if (!checkout || !existsSync(join(checkout, 'packages/client-runtime/package.json'))) {
  console.error('Usage: node scripts/extract.mjs <t3code checkout>')
  process.exit(1)
}
const commit = process.argv[3] ?? execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const { build } = createRequire(join(here, '../package.json'))('esbuild')

const packages = new Map()
const target = (entry) => (typeof entry === 'string' ? entry : target(entry.import ?? entry.default ?? entry.types))

/** Names T3 imports from its schema packages in files that come along but whose schemas nothing here uses. */
const absent = new Set()
/** A constant keeps the value T3 gives it; anything else says its own name when called. */
const contracts = ['orchestrationV2', 'providerPolicy', 'chatAttachment', 'providerRuntime']
  .map((file) => readFileSync(join(checkout, `packages/contracts/src/${file}.ts`), 'utf8')).join('\n')
const literal = (name) => (
  new RegExp(`export const ${name}(?:: [^=]+)? =\\s*("(?:[^"\\\\]|\\\\.)*"|[\\d_ *]+);`).exec(contracts)?.[1])
/** T3's name for each provider, with the driver constants it is keyed by resolved. */
const model = readFileSync(join(checkout, 'packages/contracts/src/model.ts'), 'utf8')
const drivers = new Map([...model.matchAll(/const (\w+_DRIVER_KIND) = ProviderDriverKind\.make\("(\w+)"\)/g)].map(([, name, id]) => [name, id]))
const providerNames = Object.fromEntries([...(/PROVIDER_DISPLAY_NAMES[^{]*\{([^}]+)\}/.exec(model)?.[1] ?? '')
  .matchAll(/\[(?:(\w+_DRIVER_KIND)|ProviderDriverKind\.make\("(\w+)"\))\]: "([^"]+)"/g)]
  .map(([, constant, id, name]) => [id ?? drivers.get(constant), name]))
const t3 = {
  name: 't3',
  setup(run) {
    // SwiftUI and Compose already parse Markdown. Keep T3's URL grammar and candidate ordering without
    // shipping a second Markdown engine. itemDetail's only use of replaceThreadLinks is to visit the
    // single link in a structured tool result (either a URL or a link with a title).
    run.onLoad({ filter: /[\\/]shared[\\/]src[\\/]threadLinks\.ts$/ }, ({ path }) => {
      const source = readFileSync(path, 'utf8')
      const end = source.indexOf('// A label is plain text')
      if (end < 0) throw new Error('Review the thread link parser boundary in T3 Code')
      return { loader: 'ts', contents: source.slice(0, end) + `
import { extractMarkdownLinkHrefs } from "./markdownLinks.ts"
// Native Markdown splits paragraphs, links and code. It needs the same URLs inside plain text runs.
export function bareThreadLinks(text: string) {
  return Array.from(text.matchAll(BARE_LINK), match => match[0]).filter(href => parseThreadLinkHref(href))
}
// Composer context rewriting is not part of the feed.
export const threadLinkLabelText = (text: string) => text
export function replaceThreadLinks(link: string, visit: (ref: ThreadLink) => void) {
  const ref = parseThreadLinkHref(extractMarkdownLinkHrefs(link)[0] ?? link)
  if (ref) visit(ref)
  return link
}` }
    })
    run.onResolve({ filter: /^(@t3tools\/contracts|effect|gt-i18n|gt-react-native)(\/|$)/ }, () => (
      { path: 'stand-ins', namespace: 'stand-ins', sideEffects: false }))
    run.onLoad({ filter: /.*/, namespace: 'stand-ins' }, () => ({
      loader: 'ts', resolveDir: here,
      contents: `export * from './stand-ins'
export const PROVIDER_DISPLAY_NAMES: Record<string, string> = ${JSON.stringify(providerNames)}
const unused = (name: string): any => new Proxy(() => name, { get: () => unused(name), apply: () => unused(name) })
${[...absent].map((name) => (
    `const ${name}_unused = ${literal(name) ?? `/* @__PURE__ */ unused('${name}')`}
export { ${name}_unused as ${name} }`)).join('\n')}`,
    }))
    run.onResolve({ filter: /^@t3tools\// }, ({ path }) => {
      const [, name, ...rest] = path.split('/')
      const root = join(checkout, 'packages', name)
      if (!packages.has(name)) packages.set(name, JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).exports)
      const entry = packages.get(name)[rest.length ? `./${rest.join('/')}` : '.']
      return entry ? { path: join(root, target(entry)), sideEffects: false } : { errors: [{ text: `T3 no longer has ${path}` }] }
    })
    run.onResolve({ filter: /^apps\// }, ({ path }) => ({ path: join(checkout, `${path}.ts`), sideEffects: false }))
    // Imports in unused T3 features need no install. Fail below if any survives tree shaking.
    run.onResolve({ filter: /^[a-z@]/i }, ({ path, kind }) => (
      kind === 'entry-point' ? undefined : { path, external: true, sideEffects: false }))
    // Every module T3 marks as free of side effects can be dropped when nothing here calls it.
    run.onResolve({ filter: /^\.\.?\// }, ({ path, resolveDir }) => (
      resolveDir.startsWith(checkout) ? { path: join(resolveDir, path), sideEffects: false } : undefined))
  },
}

const bundle = () => build({
  entryPoints: [join(upstream, 'entry.ts')], bundle: true, format: 'esm', platform: 'neutral', target: 'es2022',
  charset: 'utf8', legalComments: 'none', metafile: true, write: false, plugins: [t3], absWorkingDir: checkout,
  mainFields: ['module', 'main'], treeShaking: true, minifySyntax: true, logLevel: 'silent', logLimit: 0,
})
// Each pass learns the names the last one missed; a name that survives into the module is reported below.
let result
for (let pass = 0; !result; pass += 1) {
  const { errors, warnings, ...built } = await bundle().catch((failure) => {
    if (!failure.errors?.length) throw failure
    return failure
  })
  const names = [...errors, ...warnings].map(({ text }) => (
    /^(?:No matching export in .* for import "(\w+)"|Import "(\w+)" will always be undefined)/.exec(text)))
  if (errors.length && (pass > 5 || names.some((name, index) => !name && index < errors.length))) {
    console.error(errors.map(({ text, location }) => `${location?.file}:${location?.line} ${text}`).join('\n'))
    process.exit(1)
  }
  const found = names.filter(Boolean).map((name) => name[1] ?? name[2]).filter((name) => !absent.has(name))
  if (found.length) for (const name of found) absent.add(name)
  else if (errors.length) throw new Error(errors.map(({ text }) => text).join('\n'))
  else result = built
}
const [output] = Object.values(result.metafile.outputs)
if (output.imports.length) throw new Error(`Unexpected dependencies in T3 feed: ${JSON.stringify(output.imports)}`)
const files = Object.entries(output.inputs).filter(([, use]) => use.bytesInOutput > 0)
  .map(([path]) => relative(checkout, resolve(checkout, path)).replaceAll('\\', '/'))
  .filter((path) => !path.startsWith('..')).sort()
const { missing, words, english } = messagesIn(checkout, [...files, join(upstream, 'phrases.ts')], result.outputFiles[0].text)

const banner = `// Generated by scripts/extract.mjs from T3 Code ${commit.slice(0, 12)} (MIT, see LICENSE). Do not edit.\n`
writeFileSync(join(upstream, 't3.js'), banner + result.outputFiles[0].text)
for (const [locale, table] of Object.entries(words)) {
  writeFileSync(join(upstream, 'words', `${locale}.json`), `${JSON.stringify(table, null, 1)}\n`)
}
writeFileSync(join(upstream, 'words/en.json'), `${JSON.stringify(english, null, 1)}\n`)
copyFileSync(join(checkout, 'LICENSE'), join(upstream, 'LICENSE'))
writeFileSync(join(upstream, 'source.json'), `${JSON.stringify({
  repository: 'https://github.com/pingdotgg/t3code', commit, license: 'MIT', files,
}, null, 2)}\n`)
const kept = [...absent].filter((name) => new RegExp(`unused\\(["']${name}["']\\)`).test(result.outputFiles[0].text))
if (kept.length) console.log(`Stand-ins still in the module: ${kept.join(', ')}`)
console.log(`${files.length} T3 files, ${output.bytes} bytes, ${english.length} messages`)
if (missing.length) console.log(`Without a T3 translation: ${missing.join(', ')}`)
