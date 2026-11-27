import { writeFileSync } from 'node:fs'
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

function localProgram(rootNames, options, sourceRoot) {
  // Planning needs module and reference resolution, without loading or checking the external
  // declaration graph. The composite compiler still checks the whole referenced project.
  const planning = { ...options, noEmit: true, noLib: true, types: [] }
  const host = ts.createCompilerHost(planning)
  const loadSource = host.getSourceFile
  host.getSourceFile = (file, ...args) => inside(sourceRoot, file) ? loadSource(file, ...args) : undefined
  return ts.createProgram({ rootNames, options: planning, host })
}

export function writeApiCompilePlan(apiRoot, generation, mode) {
  const base = resolve(apiRoot, 'tsconfig.build.json')
  const original = parsedConfig(base)
  const { rootDir: src, outDir: dist } = original.options
  if (!src || !dist) throw new Error('The API build must declare rootDir and outDir')

  const seeds = ts.sys.readDirectory(src, ['.ts'], undefined, serviceRoots)
  if (!seeds.length) throw new Error('No services or contracts matched the API compilation project')
  const ambient = original.fileNames.filter(declarationFile)
  const files = localProgram([...seeds, ...ambient], original.options, src).getSourceFiles().map(file => file.fileName)
  const leaf = new Set(files.filter(file => !declarationFile(file)).map(file => resolve(file)))
  const output = resolve(generation, 'dist')
  const services = resolve(generation, 'services.json')
  const main = resolve(generation, 'api.json')
  const writeConfig = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
  const typecheck = mode === 'typecheck'

  writeConfig(services, {
    extends: base, files, include: [],
    compilerOptions: {
      composite: true, declaration: true, noEmitOnError: true, outDir: output,
      declarationDir: resolve(generation, 'declarations'),
      tsBuildInfoFile: resolve(generation, 'services.tsbuildinfo'),
      // These Fastify augmentations normally enter the full build from index.ts.
      types: [...(original.options.types ?? []), '@fastify/cookie', '@fastify/multipart'],
      ...(typecheck ? { emitDeclarationOnly: true } : {}),
    },
  })
  writeConfig(main, {
    extends: base, references: [{ path: services }],
    compilerOptions: {
      outDir: output, disableSourceOfProjectReferenceRedirect: true, noEmitOnError: true,
      ...(typecheck ? { noEmit: true } : {}),
    },
  })

  const leafConfig = parsedConfig(services)
  const roots = original.fileNames.filter(file => !declarationFile(file)).map(file => resolve(file))
  const programs = roots.map(source => {
    const outputs = ts.getOutputFileNames(original, source, !ts.sys.useCaseSensitiveFileNames)
    const javascript = outputs.find(file => ['.js', '.mjs', '.cjs'].some(extension => file.endsWith(extension)))
    if (!javascript) throw new Error('No original JavaScript output for ' + source)
    const compiled = relative(dist, javascript)
    const declaration = leaf.has(source)
      ? ts.getOutputFileNames(leafConfig, source, !ts.sys.useCaseSensitiveFileNames).find(declarationFile)
      : undefined
    if (leaf.has(source) && !declaration) throw new Error('No leaf declaration output for ' + source)
    return { source, compiled, ...(declaration && { declaration }) }
  })

  writeConfig(resolve(generation, 'outputs.json'), programs)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [, , generation, mode] = process.argv
  writeApiCompilePlan(fileURLToPath(new URL('../', import.meta.url)), generation, mode)
}
