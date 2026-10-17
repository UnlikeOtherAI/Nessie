// Source inventory for a manual package-wide side-effect review; never a purity proof.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import ts from 'typescript'
import { REPO_ROOT } from '../../../navigation/lib/config.mjs'

const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
assert.ok(values.evidence && isAbsolute(values.evidence)
  && !values.evidence.replaceAll('\\', '/').includes('/.worktrees/'))
const sourceRoot = resolve(REPO_ROOT, 'packages/schemas/src')
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim()
const hash = source => createHash('sha256').update(source).digest('hex')
const files = []
const collect = async directory => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory() && entry.name !== '__tests__') await collect(path)
    else if (entry.isFile() && /(?<!\.d)\.ts$/.test(entry.name)) files.push(path)
  }
}
await collect(sourceRoot)
const callName = node => ts.isCallExpression(node) || ts.isNewExpression(node)
  ? `${callName(node.expression)}()` : ts.isPropertyAccessExpression(node)
    ? `${callName(node.expression)}.${node.name.text}` : node.getText().slice(0, 100)
const modules = []
for (const path of files.sort()) {
  const source = await readFile(path, 'utf8')
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  const imports = []
  const initializers = []
  const otherStatements = []
  const locate = node => ({ line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1,
    text: node.getText(ast).replace(/\s+/g, ' ').slice(0, 300) })
  const inspect = (node, calls, effects) => {
    // Callback/function bodies run later unless a reviewed caller invokes them.
    if (ts.isFunctionLike(node)) return
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      calls.push({ ...locate(node), callee: callName(node.expression), construction: ts.isNewExpression(node) })
    }
    if ((ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment)
      || ts.isAwaitExpression(node) || ts.isDeleteExpression(node)
      || ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
        && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator))) {
      effects.push(locate(node))
    }
    ts.forEachChild(node, child => inspect(child, calls, effects))
  }
  for (const statement of ast.statements) {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) {
      if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        imports.push({ specifier: statement.moduleSpecifier.text, line: locate(statement).line,
          sideEffectOnly: ts.isImportDeclaration(statement) && !statement.importClause,
          typeOnly: ts.isExportDeclaration(statement)
            ? statement.isTypeOnly : Boolean(statement.importClause?.isTypeOnly) })
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!declaration.initializer || ts.isArrowFunction(declaration.initializer)
          || ts.isFunctionExpression(declaration.initializer)) continue
        const calls = []; const effects = []
        inspect(declaration.initializer, calls, effects)
        if (calls.length || effects.length) initializers.push({ name: declaration.name.getText(ast),
          ...locate(declaration.initializer), calls, effects })
      }
    } else if (!ts.isFunctionDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)
      && !ts.isInterfaceDeclaration(statement) && !ts.isEmptyStatement(statement)) {
      const calls = []; const effects = []
      inspect(statement, calls, effects)
      otherStatements.push({ kind: ts.SyntaxKind[statement.kind], ...locate(statement), calls, effects })
    }
  }
  modules.push({ path: relative(sourceRoot, path).replaceAll('\\', '/'), sha256: hash(source),
    imports, initializers, otherStatements })
}
const externalImports = [...new Set(modules.flatMap(module => module.imports)
  .filter(imported => !imported.typeOnly && !imported.specifier.startsWith('.'))
  .map(imported => imported.specifier))].sort()
const report = { sourceRevision: git('rev-parse', 'HEAD'), sourceTree: git('rev-parse', 'HEAD^{tree}'),
  dirty: Boolean(git('status', '--porcelain')), modules, externalImports,
  counts: { modules: modules.length, initializers: modules.reduce((sum, module) => sum + module.initializers.length, 0),
    sideEffectOnlyImports: modules.flatMap(module => module.imports).filter(imported => imported.sideEffectOnly).length,
    otherStatements: modules.flatMap(module => module.otherStatements).length },
  limitations: [
    'AST source inventory only. Calls, constructors and invoked callbacks need manual semantic review.',
    'Function bodies are excluded from immediate evaluation; local factory call targets must be followed manually.',
    'Dependency modules and emitted JavaScript require separate review; absence of flagged syntax does not establish purity.',
  ],
}
await mkdir(values.evidence, { recursive: true })
await writeFile(resolve(values.evidence, 'schema-module-effects.json'), `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify({ counts: report.counts, externalImports,
  otherStatementModules: modules.filter(module => module.otherStatements.length).map(module => ({ path: module.path,
    statements: module.otherStatements.map(statement => ({
      kind: statement.kind, line: statement.line, text: statement.text,
    })) })),
}))
