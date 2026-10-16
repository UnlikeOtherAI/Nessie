import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const API_ROOT = path.join(REPO_ROOT, 'api')
const BASELINE_PATH = path.join(REPO_ROOT, 'scripts/api-architecture-baseline.json')
const ROOT_MODULES = new Set(['index.ts', 'register-api-routes.ts'])

function posix(value) {
  return value.split(path.sep).join('/')
}

async function collectTypeScriptFiles(directory) {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await collectTypeScriptFiles(fullPath))
    else if (/\.(?:ts|mts|cts)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) files.push(fullPath)
  }
  return files.sort()
}

function sourceIsTypeOnly(node) {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause
    if (!clause) return false
    if (clause.isTypeOnly) return true
    const bindings = clause.namedBindings
    return !clause.name && ts.isNamedImports(bindings)
      && bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly)
  }
  if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) return true
    return node.exportClause && ts.isNamedExports(node.exportClause)
      && node.exportClause.elements.length > 0
      && node.exportClause.elements.every((element) => element.isTypeOnly)
  }
  return false
}

function moduleReferences(sourceFile) {
  const references = []
  const add = (specifier, typeOnly) => {
    if (specifier && ts.isStringLiteralLike(specifier)) references.push({ specifier: specifier.text, typeOnly })
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier, sourceIsTypeOnly(node))
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument
      if (ts.isLiteralTypeNode(argument)) add(argument.literal, true)
    } else if (ts.isImportEqualsDeclaration(node)
      && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression, node.isTypeOnly)
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const [argument] = node.arguments
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(sourceFile) === 'require') {
        add(argument, false)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return references
}

function stronglyConnectedComponents(nodes, edges) {
  const adjacency = new Map(nodes.map((node) => [node, []]))
  for (const edge of edges) adjacency.get(edge.from)?.push(edge.to)
  let nextIndex = 0
  const indices = new Map()
  const lowLinks = new Map()
  const stack = []
  const onStack = new Set()
  const components = []

  function connect(node) {
    indices.set(node, nextIndex)
    lowLinks.set(node, nextIndex)
    nextIndex += 1
    stack.push(node)
    onStack.add(node)
    for (const target of adjacency.get(node) ?? []) {
      if (!indices.has(target)) {
        connect(target)
        lowLinks.set(node, Math.min(lowLinks.get(node), lowLinks.get(target)))
      } else if (onStack.has(target)) {
        lowLinks.set(node, Math.min(lowLinks.get(node), indices.get(target)))
      }
    }
    if (lowLinks.get(node) === indices.get(node)) {
      const component = []
      let member
      do {
        member = stack.pop()
        onStack.delete(member)
        component.push(member)
      } while (member !== node)
      components.push(component.sort())
    }
  }

  for (const node of nodes) if (!indices.has(node)) connect(node)
  return components
}

export async function analyzeApi(apiRoot = API_ROOT) {
  const sourceRoot = path.join(apiRoot, 'src')
  const configPath = path.join(apiRoot, 'tsconfig.json')
  const config = ts.readConfigFile(configPath, ts.sys.readFile)
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'))
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, apiRoot, undefined, configPath)
  if (parsed.errors.length > 0) {
    throw new Error(ts.formatDiagnostics(parsed.errors, {
      getCurrentDirectory: ts.sys.getCurrentDirectory,
      getCanonicalFileName: (fileName) => fileName,
      getNewLine: () => ts.sys.newLine,
    }))
  }
  const files = await collectTypeScriptFiles(sourceRoot)
  const fileSet = new Set(files.map((file) => path.resolve(file)))
  const moduleResolutionCache = ts.createModuleResolutionCache(
    path.resolve(apiRoot),
    ts.sys.useCaseSensitiveFileNames ? (fileName) => fileName : (fileName) => fileName.toLowerCase(),
    parsed.options,
  )
  const edges = []
  const forbiddenEdges = []

  for (const filePath of files) {
    const absoluteFrom = path.resolve(filePath)
    const sourceText = await readFile(filePath, 'utf8')
    const sourceFile = ts.createSourceFile(filePath, sourceText, parsed.options.target ?? ts.ScriptTarget.Latest, true)
    const from = posix(path.relative(sourceRoot, absoluteFrom))
    for (const reference of moduleReferences(sourceFile)) {
      const resolved = ts.resolveModuleName(reference.specifier, sourceFile.fileName, parsed.options, ts.sys, moduleResolutionCache)
        .resolvedModule?.resolvedFileName
      if (!resolved) continue
      const absoluteTo = path.resolve(resolved)
      if (!fileSet.has(absoluteTo)) continue
      const to = posix(path.relative(sourceRoot, absoluteTo))
      const edge = { from, to, typeOnly: reference.typeOnly }
      edges.push(edge)
      const fromInServices = from.startsWith('services/')
      const toIsRoute = to.startsWith('routes/')
      const toIsRoot = !to.includes('/') && ROOT_MODULES.has(to)
      if (fromInServices && (toIsRoute || toIsRoot)) forbiddenEdges.push({
        from,
        to,
        importKind: reference.typeOnly ? 'type' : 'value',
      })
    }
  }
  const uniqueForbiddenEdges = [...new Map(forbiddenEdges.map((edge) => [edgeKey(edge), edge])).values()]

  const dependencyByKey = new Map()
  for (const edge of edges) {
    const key = `${edge.from}\0${edge.to}`
    const previous = dependencyByKey.get(key)
    dependencyByKey.set(key, { ...edge, typeOnly: previous ? previous.typeOnly && edge.typeOnly : edge.typeOnly })
  }
  const dependencies = [...dependencyByKey.values()]
  const valueEdges = dependencies.filter((edge) => !edge.typeOnly)
  const components = stronglyConnectedComponents(files.map((file) => posix(path.relative(sourceRoot, file))), valueEdges)
  const valueCycles = components.flatMap((members) => {
    const memberSet = new Set(members)
    const cycleEdges = valueEdges
      .filter((edge) => memberSet.has(edge.from) && memberSet.has(edge.to))
      .map(({ from, to }) => ({ from, to }))
      .sort((a, b) => `${a.from}\0${a.to}`.localeCompare(`${b.from}\0${b.to}`))
    return members.length > 1 || cycleEdges.some((edge) => edge.from === edge.to)
      ? [{ edges: cycleEdges }]
      : []
  }).sort((a, b) => a.edges[0].from.localeCompare(b.edges[0].from))

  return {
    forbiddenEdges: uniqueForbiddenEdges.sort((a, b) => edgeKey(a).localeCompare(edgeKey(b))),
    valueCycles,
  }
}

function edgeKey(edge) {
  return `${edge.from}\0${edge.to}\0${edge.importKind ?? ''}`
}

function cycleKey(cycle) {
  return cycle.edges.map(edgeKey).sort().join('\n')
}

const LEGACY_SEED = Object.freeze({
  forbiddenEdges: Object.freeze([
    'services/agent-card-executor-review.ts\0routes/types.ts\0type',
    'services/agent-card-model-replacement.ts\0routes/types.ts\0type',
    'services/agent-card-response-announce.ts\0routes/types.ts\0type',
    'services/agent-card-response.ts\0routes/types.ts\0type',
    'services/agent-store-seeding.ts\0routes/types.ts\0type',
    'services/board-source-webhook-removal.ts\0routes/types.ts\0type',
    'services/comms/contacts/agent-operations.ts\0routes/types.ts\0type',
    'services/comms/sms-authority.ts\0routes/types.ts\0type',
    'services/custom-theme-access.ts\0routes/types.ts\0type',
    'services/disclosure-grant-realtime.ts\0routes/types.ts\0type',
    'services/local-password-login.ts\0routes/auth-shared.ts\0type',
    'services/local-password-login.ts\0routes/types.ts\0type',
    'services/mail-compose-card-cancel.ts\0routes/types.ts\0type',
    'services/mail-compose-card-send.ts\0routes/types.ts\0type',
    'services/mail-send-files.ts\0routes/types.ts\0type',
    'services/ops-health.ts\0routes/auth-rate-limit.ts\0value',
  ]),
  valueCycles: Object.freeze([
    'routes/mailbox-connections.ts\0routes/private-mailbox-transfer.ts\0\n'
      + 'routes/private-mailbox-transfer.ts\0routes/mailbox-connections.ts\0',
    'services/comms/contacts/assignment.ts\0services/comms/contacts/suggestion-rekey.ts\0\n'
      + 'services/comms/contacts/read.ts\0services/comms/contacts/assignment.ts\0\n'
      + 'services/comms/contacts/suggestion-rekey.ts\0services/comms/contacts/suggestion-rows.ts\0\n'
      + 'services/comms/contacts/suggestion-rows.ts\0services/comms/contacts/read.ts\0',
    'services/voice/voice-context.ts\0services/voice/voice-tools.ts\0\n'
      + 'services/voice/voice-session.ts\0services/voice/voice-context.ts\0\n'
      + 'services/voice/voice-tools.ts\0services/voice/voice-session.ts\0',
  ]),
})

export function compareBaseline(actual, baseline) {
  const errors = []
  for (const section of ['forbiddenEdges', 'valueCycles']) {
    const keyOf = section === 'forbiddenEdges' ? edgeKey : cycleKey
    const actualByKey = new Map(actual[section].map((entry) => [keyOf(entry), entry]))
    const baselineByKey = new Map(baseline[section].map((entry) => [keyOf(entry), entry]))
    const seededKeys = new Set(LEGACY_SEED[section])
    for (const [key, entry] of actualByKey) {
      if (!baselineByKey.has(key)) errors.push(`new ${section === 'forbiddenEdges' ? 'forbidden edge' : 'value cycle'}: ${JSON.stringify(entry)}`)
    }
    for (const [key, entry] of baselineByKey) {
      if (!seededKeys.has(key)) errors.push(`baseline ${section === 'forbiddenEdges' ? 'edge' : 'cycle'} exceeds the immutable legacy seed: ${JSON.stringify(entry)}`)
      if (!actualByKey.has(key)) errors.push(`stale baseline ${section === 'forbiddenEdges' ? 'edge' : 'cycle'}: ${JSON.stringify(entry)}`)
      if (typeof entry.reason !== 'string' || entry.reason.trim().length === 0) {
        errors.push(`baseline ${section === 'forbiddenEdges' ? 'edge' : 'cycle'} needs an ownership reason: ${JSON.stringify(entry)}`)
      }
    }
  }
  return errors
}

async function main() {
  const actual = await analyzeApi()
  if (process.argv.includes('--print-candidate')) {
    process.stdout.write(`${JSON.stringify({ version: 1, ...actual }, null, 2)}\n`)
    return
  }
  const baseline = JSON.parse(await readFile(BASELINE_PATH, 'utf8'))
  const errors = compareBaseline(actual, baseline)
  if (errors.length) {
    process.stderr.write(`API architecture boundary failed:\n${errors.map((error) => `- ${error}`).join('\n')}\n`)
    process.exitCode = 1
    return
  }
  process.stdout.write(`API architecture boundaries match the annotated baseline (${actual.forbiddenEdges.length} service ownership edges; ${actual.valueCycles.length} value-cycle components).\n`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
