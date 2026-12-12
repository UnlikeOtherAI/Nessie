import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('..', import.meta.url))
const base = process.argv[2] ?? '7df77e8567b657d4f01e440c10ae0f5502a4cf4b'
const prefix = 'api/src/routes/'
const agentFiles = ['agents', 'agent-creation-routes', 'agent-configuration-routes',
  'agent-appearance-routes', 'agent-bindings-routes', 'agent-activity-routes', 'agent-avatar-admission']
const dashboardFiles = ['dashboards', 'dashboard-route-context', 'dashboard-sources-routes', 'dashboard-sharing-routes']
const hash = (text) => createHash('sha256').update(text).digest('hex')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd()
const parse = (path, source) => {
  const file = ts.createSourceFile(path, source.replaceAll('\r\n', '\n'), ts.ScriptTarget.Latest, true)
  assert.equal(file.parseDiagnostics.length, 0, `Syntax diagnostics: ${path}`)
  return file
}
const current = (path) => parse(path, readFileSync(new URL('../' + path, import.meta.url), 'utf8'))
const previous = (name) => parse(prefix + name + '.ts', git('show', `${base}:${prefix}${name}.ts`))
const before = [previous('agents'), previous('dashboards'), previous('knowledge-base')]
const after = [...agentFiles, ...dashboardFiles, 'knowledge-base'].map((name) => current(prefix + name + '.ts'))
const contracts = current('api/src/contracts/dashboards.ts')
const walk = (node, visit) => { visit(node); ts.forEachChild(node, (child) => walk(child, visit)) }
const variables = (files) => {
  const found = new Map()
  for (const file of files) walk(file, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) found.set(node.name.text, { file, node })
  })
  return found
}
const oldVariables = variables(before)
const newVariables = variables([...after, contracts])
const imported = (file) => {
  const bindings = new Map()
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue
    const clause = statement.importClause
    const source = statement.moduleSpecifier.text
    if (clause.name) bindings.set(clause.name.text, `${source}:default`)
    const names = clause.namedBindings
    if (names && ts.isNamespaceImport(names)) bindings.set(names.name.text, `${source}:*`)
    if (names && ts.isNamedImports(names)) for (const name of names.elements) {
      bindings.set(name.name.text, `${source}:${name.propertyName?.text ?? name.name.text}`)
    }
  }
  return bindings
}
const references = (node) => {
  const names = new Set()
  walk(node, (child) => { if (ts.isIdentifier(child)) names.add(child.text) })
  return names
}
const assertImports = (oldFile, newFile, node) => {
  const oldImports = imported(oldFile), newImports = imported(newFile)
  for (const name of references(node)) if (oldImports.has(name)) {
    assert.equal(newImports.get(name), oldImports.get(name), `Import binding changed: ${name} in ${newFile.fileName}`)
  }
}
const route = (node, file) => {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return null
  const member = node.expression
  if (member.expression.getText(file) !== 'app' || !['get', 'post', 'put', 'patch', 'delete'].includes(member.name.text)) {
    return null
  }
  assert.ok(ts.isStringLiteral(node.arguments[0]), 'A route path must remain a literal')
  return `${member.name.text.toUpperCase()} ${node.arguments[0].text}`
}
const routes = (files) => {
  const found = new Map()
  for (const file of files) walk(file, (node) => {
    const key = route(node, file)
    if (key) {
      assert.ok(!found.has(key), `Duplicate route: ${key}`)
      found.set(key, { file, node })
    }
  })
  return found
}
const oldRoutes = routes(before), newRoutes = routes(after)
assert.deepEqual([...newRoutes.keys()].sort(), [...oldRoutes.keys()].sort(), 'Owned method/path set changed')
const routeEvidence = [...oldRoutes].map(([key, original]) => {
  const next = newRoutes.get(key)
  assert.equal(next.node.getText(next.file), original.node.getText(original.file), `Registration/handler changed: ${key}`)
  assertImports(original.file, next.file, original.node)
  return { route: key, before: original.file.fileName, after: next.file.fileName,
    registrationSha256: hash(original.node.getText(original.file)),
    handlerSha256: hash(original.node.arguments.at(-1).getText(original.file)) }
})

const sharedNames = ['AgentMessagesQuerySchema', 'validateAgentAvatarAttachment', 'sendDashboardError',
  'contextFor', 'dashboardForWidget', 'applyAndPublish', 'CreateDashboardBodySchema', 'CreateSourceBodySchema',
  'ImportStaticSourceBodySchema', 'ProbeBodySchema', 'CredentialBodySchema', 'IdParamsSchema',
  'EmbedBodySchema', 'GrantBodySchema']
const sharedEvidence = sharedNames.map((name) => {
  const old = oldVariables.get(name), next = newVariables.get(name)
  assert.ok(old && next, `Missing shared responsibility: ${name}`)
  const text = old.node.initializer.getText(old.file)
  assert.equal(next.node.initializer.getText(next.file), text, `Shared implementation changed: ${name}`)
  assertImports(old.file, next.file, old.node.initializer)
  return { name, before: old.file.fileName, after: next.file.fileName, initializerSha256: hash(text) }
})

const expand = (name, definitions, stack = []) => {
  assert.ok(!stack.includes(name), `Recursive registrar: ${name}`)
  const { file, node } = definitions.get(name)
  const output = []
  for (const statement of node.initializer.body.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue
    const call = statement.expression, key = route(call, file)
    if (key) output.push(key)
    else if (ts.isIdentifier(call.expression) && call.expression.text.startsWith('register')) {
      if (definitions.has(call.expression.text)) output.push(...expand(call.expression.text, definitions, [...stack, name]))
      else output.push(call.getText(file))
    }
  }
  return output
}
for (const name of ['registerAgentRoutes', 'registerDashboardRoutes']) {
  assert.deepEqual(expand(name, newVariables), expand(name, oldVariables), `${name} registration order changed`)
}
const callsIn = (name, called) => {
  const { node } = newVariables.get(name), found = []
  walk(node.initializer.body, (child) => {
    if (ts.isCallExpression(child) && ts.isIdentifier(child.expression) && child.expression.text === called) {
      found.push(child)
    }
  })
  return found
}
assert.equal(callsIn('registerAgentRoutes', 'createKnowledgeAccess').length, 1)
for (const name of ['registerAgentCreationRoutes', 'registerAgentConfigurationRoutes', 'registerAgentCloneRoutes']) {
  const calls = callsIn('registerAgentRoutes', name)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].arguments[2].getText(), 'coreKnowledge', 'The canonical core provider must remain shared')
}
assert.equal(callsIn('registerDashboardRoutes', 'createDashboardRouteContext').length, 1)
for (const name of ['registerDashboardSourcesRoutes', 'registerDashboardSharingRoutes']) {
  const calls = callsIn('registerDashboardRoutes', name)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].arguments[2].getText(), 'context', 'Dashboard registrars must share one route context')
}
for (const name of ['contextFor', 'dashboardForWidget', 'applyAndPublish']) {
  const { node } = newVariables.get(name)
  let owner = node.parent
  while (owner && !ts.isVariableDeclaration(owner)) owner = owner.parent
  assert.equal(owner?.name.getText(), 'createDashboardRouteContext',
    `${name} must remain inside the per-registration context factory`)
}
const print = ts.createPrinter({ removeComments: true })
const oldDashboardDeps = oldVariables.get('registerDashboardRoutes').node.initializer.parameters[1].type
const dashboardDeps = after.flatMap((file) => file.statements)
  .find((node) => ts.isTypeAliasDeclaration(node) && node.name.text === 'DashboardRouteDeps')
assert.equal(print.printNode(ts.EmitHint.Unspecified, dashboardDeps.type, dashboardDeps.getSourceFile()),
  print.printNode(ts.EmitHint.Unspecified, oldDashboardDeps, oldDashboardDeps.getSourceFile()), 'Dashboard dependency type changed')

const knowledgePath = prefix + 'knowledge-base.ts'
const knowledgeBytes = readFileSync(new URL('../' + knowledgePath, import.meta.url))
const oldKnowledge = execFileSync('git', ['show', `${base}:${knowledgePath}`], { cwd: root })
assert.ok(knowledgeBytes.equals(oldKnowledge), 'Accepted Documents owner must remain byte-identical')
const report = {
  baseCommit: git('rev-parse', base), baseTree: git('rev-parse', `${base}^{tree}`),
  directRoutes: {
    agents: routeEvidence.filter((row) => row.before.endsWith('/agents.ts')).length,
    dashboards: routeEvidence.filter((row) => row.before.endsWith('/dashboards.ts')).length,
    retainedKnowledge: routeEvidence.filter((row) => row.before.endsWith('/knowledge-base.ts')).length,
    total: routeEvidence.length,
  },
  registrationOrderPreserved: true, importedCallbackBindingsPreserved: true,
  oneCanonicalAgentCoreProvider: true, oneDashboardRouteContext: true,
  knowledgeBlobUnchanged: { path: knowledgePath, sha256: hash(knowledgeBytes) },
  sharedResponsibilities: sharedEvidence, registrations: routeEvidence,
}
if (process.argv.includes('--write')) writeFileSync(new URL('../docs/testing/route-size-boundaries-source.json', import.meta.url),
  JSON.stringify(report, null, 2) + '\n')
console.log(`PASS: ${routeEvidence.length} exact registrations/handlers; ${sharedEvidence.length} shared initializers; `
  + 'registration order, callback imports, shared contexts and unchanged Documents owner.')
