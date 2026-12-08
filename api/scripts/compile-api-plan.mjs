import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Follow TypeScript's local dependency graph so shared implementation has one owner.
const serviceRoots = ['services/**/*.ts', 'contracts/**/*.ts']
const diagnostic = ({ messageText }) => ts.flattenDiagnosticMessageText(messageText, '\n')
const parsedConfig = file => {
  const config = ts.getParsedCommandLineOfConfigFile(file, undefined, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic: error => { throw new Error(diagnostic(error)) },
  })
  if (!config || config.errors.length) throw new Error(config?.errors.map(diagnostic).join('\n') || 'Invalid API config')
  return config
}
const declarationFile = file => ['.d.ts', '.d.mts', '.d.cts'].some(extension => file.endsWith(extension))

const inside = (directory, file) => {
  const path = relative(directory, file)
  return path && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

const toPosix = value => value.replaceAll('\\', '/')

const toRelPosix = (fromDir, target) => {
  const rel = toPosix(relative(fromDir, target))
  if (!rel) return '.'
  if (isAbsolute(rel)) return toPosix(target)
  return rel.startsWith('.') ? rel : `./${rel}`
}

const toApiPosix = (apiDirectory, target) => toPosix(relative(apiDirectory, target))

function localProgram(rootNames, options, sourceRoot) {
  // Planning needs module and reference resolution, without loading or checking the external
  // declaration graph. The composite compiler still checks the whole referenced project.
  const planning = { ...options, noEmit: true, noLib: true, types: [] }
  const host = ts.createCompilerHost(planning)
  const loadSource = host.getSourceFile
  host.getSourceFile = (file, ...args) => inside(sourceRoot, file) ? loadSource(file, ...args) : undefined
  return ts.createProgram({ rootNames, options: planning, host })
}

export function writeApiCompilePlan(apiRoot, cacheDir, mode) {
  if (mode !== 'build' && mode !== 'typecheck') throw new Error('Expected build or typecheck')
  const resolvedApiRoot = resolve(apiRoot)
  const resolvedCacheDir = resolve(cacheDir)
  mkdirSync(resolvedCacheDir, { recursive: true })

  const base = resolve(resolvedApiRoot, 'tsconfig.build.json')
  const original = parsedConfig(base)
  const { rootDir: src, outDir: dist } = original.options
  if (!src || !dist) throw new Error('The API build must declare rootDir and outDir')

  const seeds = ts.sys.readDirectory(src, ['.ts'], undefined, serviceRoots)
  if (!seeds.length) throw new Error('No services or contracts matched the API compilation project')
  const ambient = original.fileNames.filter(declarationFile)
  const files = localProgram([...seeds, ...ambient], original.options, src).getSourceFiles().map(file => file.fileName)
  const leaf = new Set(files.filter(file => !declarationFile(file)).map(file => resolve(file)))
  const relativeFiles = [...new Set(files.map(file => toRelPosix(resolvedCacheDir, resolve(file))))].sort()

  const services = resolve(resolvedCacheDir, 'services.json')
  const main = resolve(resolvedCacheDir, 'api.json')
  const writeConfig = (file, data) => {
    const next = JSON.stringify(data, null, 2) + '\n'
    // Preserve file mtimes across warm runs so incremental tsc keeps its build cache valid.
    if (existsSync(file) && readFileSync(file, 'utf8') === next) return
    writeFileSync(file, next)
  }
  const typecheck = mode === 'typecheck'

  writeConfig(services, {
    extends: toRelPosix(resolvedCacheDir, base),
    files: relativeFiles,
    include: [],
    compilerOptions: {
      composite: true,
      declaration: true,
      noEmitOnError: true,
      outDir: './output',
      declarationDir: './services-out',
      tsBuildInfoFile: './services.tsbuildinfo',
      // These Fastify augmentations normally enter the full build from index.ts.
      types: [...(original.options.types ?? []), '@fastify/cookie', '@fastify/multipart'],
      ...(typecheck ? { emitDeclarationOnly: true } : {}),
    },
  })
  writeConfig(main, {
    extends: toRelPosix(resolvedCacheDir, base),
    references: [{ path: './services.json' }],
    compilerOptions: {
      incremental: true,
      outDir: './output',
      tsBuildInfoFile: './api.tsbuildinfo',
      disableSourceOfProjectReferenceRedirect: true,
      noEmitOnError: true,
      ...(typecheck ? { noEmit: true } : {}),
    },
  })

  const leafConfig = parsedConfig(services)
  const roots = original.fileNames.filter(file => !declarationFile(file)).map(file => resolve(file))
  const programs = roots.map(source => {
    const outputs = ts.getOutputFileNames(original, source, !ts.sys.useCaseSensitiveFileNames)
    const javascript = outputs.find(file => ['.js', '.mjs', '.cjs'].some(extension => file.endsWith(extension)))
    if (!javascript) throw new Error('No original JavaScript output for ' + source)
    const compiled = toPosix(relative(dist, javascript))
    const declaration = leaf.has(source)
      ? ts.getOutputFileNames(leafConfig, source, !ts.sys.useCaseSensitiveFileNames).find(declarationFile)
      : undefined
    if (leaf.has(source) && !declaration) throw new Error('No leaf declaration output for ' + source)
    return {
      source: toApiPosix(resolvedApiRoot, source),
      compiled,
      ...(declaration && { declaration: toApiPosix(resolvedApiRoot, resolve(declaration)) }),
    }
  }).sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0))

  writeConfig(resolve(resolvedCacheDir, 'outputs.json'), programs)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [, , cacheDir, mode, customApiRoot] = process.argv
  const defaultApiRoot = fileURLToPath(new URL('../', import.meta.url))
  writeApiCompilePlan(customApiRoot ? resolve(customApiRoot) : defaultApiRoot, resolve(cacheDir), mode)
}
