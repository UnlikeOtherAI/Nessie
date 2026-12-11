import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve as resolvePath } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolvePath(dirname(fileURLToPath(import.meta.url)), '../..')
const packages = join(root, 'packages')
const sourceExports = new Map()
const workspaceDirs = readdirSync(packages, { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => join(packages, entry.name))
workspaceDirs.push(join(root, 'worker'))
for (const dir of workspaceDirs) {
  if (!existsSync(join(dir, 'package.json'))) continue
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  for (const [key, target] of Object.entries(pkg.exports ?? {})) {
    const types = target?.types
    if (typeof types !== 'string' || !types.startsWith('./src/') || !types.endsWith('.ts') || types.endsWith('.d.ts')) continue
    if (!existsSync(join(dir, types))) continue
    sourceExports.set(key === '.' ? pkg.name : pkg.name + key.slice(1), pathToFileURL(join(dir, types)).href)
  }
}

sourceExports.set('@nessie/executor-manage/coding-session-tools', pathToFileURL(join(packages, 'executor-manage/src/coding-session-tool-adapter.ts')).href)

sourceExports.set('@prisma/client', pathToFileURL(join(process.env.CHAT_WARM_CACHE, 'node_modules/.prisma/client/index.js')).href)
const depsRoot = process.env.CHAT_WARM_CACHE
export function resolve(specifier, context, next) {
  const workspace = sourceExports.get(specifier)
  if (workspace) return next(workspace, context)
  if (context.parentURL?.startsWith(pathToFileURL(root).href + '/') &&
      !specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.includes(':')) {
    const sourcePath = relative(root, fileURLToPath(context.parentURL))
    return next(specifier, { ...context, parentURL: pathToFileURL(join(depsRoot, sourcePath)).href })
  }
  return next(specifier, context)
}


