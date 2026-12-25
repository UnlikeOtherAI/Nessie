/**
 * Prepares admin source for Hermes, before Babel sees it. Metro and `scripts/check-admin-bundle.mjs` both
 * use this, so what the check bundles is what the app bundles.
 *
 * 1. Components only the web app draws are cut (metro-admin-views.js).
 * 2. A file that reads a browser name imports it from `@nessie/admin-browser` instead of finding it on the
 *    global object. React Native decides what platform it is on by looking at globals such as `document`, and
 *    so do libraries, so those names must stay out of the global object of the app.
 * 3. `import.meta.env`, which Hermes cannot parse, becomes the same settings from the app.
 * 4. The router leaves some `import()` calls to the browser, for the server rendering the app does not use.
 *    Hermes cannot parse them and Metro cannot follow them, so they become a promise that fails when called.
 */
const ts = require('typescript')
const { cutViews } = require('./metro-admin-views')

/** What `src/admin-host/browser/scope.ts` exports. */
const BROWSER_NAMES = new Set([
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'globalThis', 'fetch', 'XMLHttpRequest',
  'Blob', 'File', 'FileReader', 'FormData', 'Image', 'URL', 'Event', 'CustomEvent', 'EventTarget', 'Node',
  'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLScriptElement',
  'getComputedStyle',
])
const ENVIRONMENT = 'adminBuildEnvironment'
const SCOPED = /(?:^|[/\\])(?:admin|packages[/\\]client-core)[/\\]src[/\\].*\.tsx?$/

const isAdminSource = filename => SCOPED.test(filename)

/** Names the file declares or imports itself. They win over the browser's. */
function ownNames(file) {
  const names = new Set()
  const bind = name => {
    if (ts.isIdentifier(name)) names.add(name.text)
    else for (const element of name.elements) if (ts.isBindingElement(element)) bind(element.name)
  }
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) statement.declarationList.declarations.forEach(item => bind(item.name))
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
      names.add(statement.name.text)
    }
    const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined
    if (clause?.name) names.add(clause.name.text)
    if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) names.add(clause.namedBindings.name.text)
    if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) names.add(element.name.text)
    }
  }
  return names
}

const isPropertyName = node => {
  const { parent } = node
  return (ts.isPropertyAccessExpression(parent) && parent.name === node)
    || ((ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent))
      && parent.name === node)
    || (ts.isBindingElement(parent) && parent.propertyName === node)
}

const isEnvironment = node => ts.isPropertyAccessExpression(node) && node.name.text === 'env'
  && ts.isMetaProperty(node.expression) && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword

/** A name that is shadowed further in is imported needlessly, which changes nothing. */
function scopeBrowser(source, filename) {
  const kind = filename.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, kind)
  const own = ownNames(file)
  const names = new Set()
  const environment = []
  const visit = node => {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node)) return
    if (ts.isModuleDeclaration(node)) return
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return
    if (isEnvironment(node)) {
      environment.push(node)
      return
    }
    if (ts.isIdentifier(node) && BROWSER_NAMES.has(node.text) && !own.has(node.text) && !isPropertyName(node)) {
      names.add(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  if (names.size === 0 && environment.length === 0) return source
  let result = ''
  let position = 0
  for (const node of environment) {
    result += source.slice(position, node.getStart(file)) + ENVIRONMENT
    position = node.end
  }
  if (environment.length) names.add(ENVIRONMENT)
  // On the first line, so every line keeps its number.
  return `import { ${[...names].join(', ')} } from '@nessie/admin-browser'; ${result}${source.slice(position)}`
}

const ROUTER = /[/\\]node_modules[/\\]react-router[/\\]/
const LEFT_TO_BROWSER = /\bimport\((?=\s*\/\* @vite-ignore \*\/)/g
const REFUSED = "(name => Promise.reject(new Error('The app cannot load ' + name)))("

const adaptAdminSource = (source, filename) => {
  if (ROUTER.test(filename)) return source.replace(LEFT_TO_BROWSER, REFUSED)
  return isAdminSource(filename) ? scopeBrowser(cutViews(source, filename), filename) : source
}

module.exports = { adaptAdminSource, isAdminSource }
