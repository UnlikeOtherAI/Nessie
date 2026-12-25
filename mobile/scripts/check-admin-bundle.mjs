/**
 * Bundles the Admin host the way Metro will, without Metro: the same aliases (metro-admin-resolve.js) and
 * the same source changes (metro-admin-source.js), for no platform in particular. It fails on an import that
 * cannot be resolved, on a package that needs a page, on a second copy of React, the router, the query client
 * or i18next, and on words or breakpoints that no longer match the web app. Whether Hermes accepts the result is
 * for the step beside it in the `mobile-check` recipe, which runs Metro itself.
 *
 *   pnpm --filter @nessie/mobile build:packages && node mobile/scripts/check-admin-bundle.mjs
 *
 * `--json <file>` also writes esbuild's metafile.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import path from 'node:path'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const { adminTarget, SINGLETONS, workspace } = require('../metro-admin-resolve.js')
const { adaptAdminSource, isAdminSource } = require('../metro-admin-source.js')

const mobile = path.join(workspace, 'mobile')
const entry = path.join(mobile, 'src/admin-host/index.ts')
const locales = path.join(workspace, 'admin/src/i18n/locales')

/** Supplied by the native build. Metro resolves these for real. */
const NATIVE = new RegExp(`^(?:${[
  'react-native', '@react-native', '@react-native-async-storage', '@react-native-firebase', '@dr\\.pogodin',
  'expo', 'expo-[\\w-]+', '@expo', '@sentry/react-native', '@sentry/core',
].join('|')})(?:/|$)`)
/** Packages that draw in, or listen to, a page. */
const PAGE_ONLY = new RegExp(`^(?:${[
  'react-dom', 'react-router-dom', '@tiptap', 'prosemirror-[\\w-]+', '@dnd-kit', 'pdfjs-dist', 'react-pdf', 'recharts',
  'd3(?:-[\\w-]+)?', 'mermaid', '@?codemirror', '@lezer', 'monaco-editor', 'konva', 'react-konva', 'react-easy-crop',
  '@radix-ui', '@floating-ui', 'framer-motion', 'motion', '@tanstack/react-virtual', 'dompurify', '@xterm', 'xterm',
  '@tauri-apps', '@sentry/browser', '@sentry/react', 'livekit-client', 'yjs', 'y-[\\w-]+', '@ironcalc',
].join('|')})(?:/|$)`)

/** Named as esbuild's own report names a file, with forward slashes on Windows too. */
const relative = file => path.relative(workspace, file).split(path.sep).join('/')
const packageOf = file => {
  const inside = file.split(`${path.sep}node_modules${path.sep}`).at(-1)
  if (inside === file) return null
  const parts = inside.split(path.sep)
  return parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

const unresolved = []
const pageOnly = []
const singletons = new Map()

const admin = {
  name: 'nessie-admin',
  setup(api) {
    api.onResolve({ filter: /.*/ }, async args => {
      if (args.pluginData?.settled || args.kind === 'entry-point') return undefined
      const target = adminTarget(args.path, args.importer)
      if (NATIVE.test(target)) return { path: target, external: true }
      if (PAGE_ONLY.test(target)) pageOnly.push({ target, importer: args.importer })
      const found = await api.resolve(target, {
        importer: args.importer, kind: args.kind, resolveDir: args.resolveDir, pluginData: { settled: true },
      })
      if (found.errors.length) {
        const optional = isBuiltin(target) && args.importer.includes('node_modules')
        unresolved.push({ target, importer: args.importer, optional })
        return { path: target, external: true }
      }
      if (SINGLETONS.test(target)) {
        const name = target.match(SINGLETONS)[0].replace(/\/$/, '')
        const folder = found.path.slice(0, found.path.lastIndexOf(`node_modules${path.sep}${name}`) + 13 + name.length)
        singletons.set(name, (singletons.get(name) ?? new Set()).add(folder))
      }
      return found
    })
    api.onLoad({ filter: /\.tsx?$/ }, ({ path: file }) => {
      if (file.includes('node_modules')) return undefined
      const source = expandContexts(adaptAdminSource(readFileSync(file, 'utf8'), file), file)
      return { contents: source, loader: file.endsWith('x') ? 'tsx' : 'ts', resolveDir: path.dirname(file) }
    })
  },
}

const CONTEXT = /require\.context\(\s*'([^']+)',\s*false,\s*\/((?:\\.|[^/\\])+)\/\s*\)/g
const expandContexts = (source, file) => source.replace(CONTEXT, (_, folder, pattern) => {
  const wanted = new RegExp(pattern)
  const entries = readdirSync(path.resolve(path.dirname(file), folder)).map(name => `./${name}`)
    .filter(id => wanted.test(id)).map(id => `${JSON.stringify(id)}: () => require('${folder}/${id.slice(2)}')`)
  return `(() => { const all = { ${entries.join(', ')} }
    return Object.assign(id => all[id](), { keys: () => Object.keys(all) }) })()`
})

const result = await build({
  absWorkingDir: workspace,
  bundle: true,
  conditions: ['react-native', 'module', 'import', 'default'],
  define: { __DEV__: 'false', 'process.env.NODE_ENV': '"production"' },
  entryPoints: [entry],
  format: 'esm',
  jsx: 'automatic',
  logLevel: 'silent',
  mainFields: ['react-native', 'browser', 'module', 'main'],
  metafile: true,
  minify: true,
  platform: 'neutral',
  plugins: [admin],
  write: false,
}).catch(error => {
  for (const { text, location } of error.errors ?? [{ text: String(error) }]) {
    console.error(`  ${location ? `${location.file}:${location.line} ` : ''}${text}`)
  }
  report(null)
  process.exit(1)
})

/** The shortest way from the host to a file, which names what has to be cut. */
function chainTo(file, inputs) {
  const parents = new Map([[relative(entry), null]])
  const queue = [relative(entry)]
  for (const input of queue) {
    if (input === file) break
    for (const { path: next } of inputs[input]?.imports ?? []) {
      if (!parents.has(next) && inputs[next]) {
        parents.set(next, input)
        queue.push(next)
      }
    }
  }
  const chain = []
  for (let at = file; at; at = parents.get(at)) chain.push(at)
  return chain.reverse()
}

/** Word files the host leaves out on purpose: the finance sheets, and the headlines of the web sign-in page. */
function leftOutWords(files) {
  const folder = path.join(locales, 'en-GB')
  const bundled = new Set(files.filter(file => file.startsWith(relative(folder))).map(file => path.basename(file)))
  return readdirSync(folder).filter(name => !bundled.has(name)).map(name => path.parse(name).name)
}

/** Words that admin source names but the bundle leaves out, which would show as raw keys. */
function missingWords(inputs) {
  const files = Object.keys(inputs)
  const left = leftOutWords(files)
  return files.filter(file => isAdminSource(file) && !file.startsWith('admin/src/i18n/')).flatMap(file => {
    const source = adaptAdminSource(readFileSync(path.join(workspace, file), 'utf8'), file)
    return left.filter(name => new RegExp(`['"\`]${name}['"\`:]`).test(source)).map(name => `${name} (${file})`)
  })
}

function wrongBreakpoints() {
  const css = readFileSync(path.join(workspace, 'admin/src/styles.css'), 'utf8')
  const media = readFileSync(path.join(mobile, 'src/admin-host/browser/media.ts'), 'utf8')
  return [...css.matchAll(/(--breakpoint-\w+):\s*([\d.]+rem)/g)].map(([, name, width]) => ({ name, width }))
    .filter(({ name, width }) => !media.includes(`'${name}': '${width}'`)).map(({ name, width }) => `${name} ${width}`)
}

function report(metafile) {
  const inputs = metafile?.inputs ?? {}
  const problems = []
  const note = (title, lines) => {
    if (!lines.length) return
    problems.push(title)
    console.error(`\n${title}`)
    for (const line of [...new Set(lines)].sort()) console.error(`  ${line}`)
  }
  const from = importer => {
    const chain = chainTo(relative(importer), inputs)
    return chain.length > 1 ? chain.slice(-4).join(' > ') : relative(importer)
  }
  const required = unresolved.filter(item => !item.optional)
  note('Unresolved imports', required.map(item => `${item.target}  from ${from(item.importer)}`))
  if (required.some(item => /^@(?:nessie|unlikeotherai)\//.test(item.target))) {
    console.error('  Build the workspace packages first: pnpm --filter @nessie/mobile build:packages')
  }
  note('Packages that need a page', pageOnly.map(item => `${item.target}  from ${from(item.importer)}`))
  note('More than one copy', [...singletons].filter(([, folders]) => folders.size > 1)
    .map(([name, folders]) => `${name}: ${[...folders].map(relative).join(', ')}`))
  if (metafile) note('Words the bundle leaves out', missingWords(inputs))
  note('Breakpoints that differ from admin/src/styles.css', wrongBreakpoints())
  const optional = unresolved.filter(item => item.optional)
  if (optional.length) {
    const names = [...new Set(optional.map(item => item.target))]
    console.log(`Node built-ins that a package only tries: ${names.join(', ')}`)
  }
  return problems
}

const problems = report(result.metafile)
const [output] = Object.values(result.metafile.outputs)
const bytes = test => Object.entries(output.inputs)
  .reduce((total, [file, { bytesInOutput }]) => total + (test(file) ? bytesInOutput : 0), 0)
const megabytes = count => `${(count / 1024 / 1024).toFixed(2)} MB`
const words = bytes(file => file.includes('/locales/'))
const inputs = Object.keys(result.metafile.inputs)
const packages = [...new Set(inputs.map(file => packageOf(path.join(workspace, file))).filter(Boolean))].sort()

const fromAdmin = inputs.filter(file => file.startsWith('admin/src/')).length
console.log(`Modules: ${inputs.length}, ${fromAdmin} of them from admin/src`)
console.log(`Packages bundled: ${packages.join(', ')}`)
console.log(`Words left out on purpose: ${leftOutWords(inputs).join(', ')}`)
console.log(`Minified: ${megabytes(output.bytes)}, of which words ${megabytes(words)}`)
const at = process.argv.indexOf('--json')
if (at > 0) writeFileSync(process.argv[at + 1], JSON.stringify(result.metafile))
if (problems.length) {
  console.error(`\nThe Admin host does not bundle: ${problems.join('; ').toLowerCase()}.`)
  process.exit(1)
}
console.log('The Admin host bundles.')
