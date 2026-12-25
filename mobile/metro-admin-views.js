/**
 * Cuts the web views out of admin source before Metro transforms it.
 *
 * The Admin controllers (admin/src/pages/admin/native-admin) share hooks and constants with the web
 * pages, and many of those live in a file beside the component that draws them. A page component pulls in
 * the editors, canvases and drag libraries it renders, none of which can run on Hermes. This keeps every
 * hook, constant and function of a file and replaces only the components, then drops whatever nothing
 * left in the file refers to. The web build never sees it.
 *
 * It works on one file at a time, so it needs no list of files and adding a component needs no change here.
 * Lines keep their numbers, so stack traces and breakpoints still point at the source.
 */
const ts = require('typescript')

/** Components that render only a context or a redirect, which the controllers do mount. */
const KEPT = new RegExp(`^(?:${[
  'RedirectRoute', 'DesignerAssistantPanelProvider', 'KnowledgeProvider', 'LocalBackProvider', 'TeamQueryProvider',
  'FontScaleProvider', 'AgentIdentityProvider', 'ApiClientProvider',
].join('|')})$`)
const PURE_CALLS = new Set([
  'lazy', 'lazyDoorway', 'memo', 'forwardRef', 'createContext', 'Set', 'Map', 'WeakMap', 'WeakSet', 'RegExp',
])
const LITERAL_KEYWORDS = new Set([ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword])

const blank = text => text.replace(/[^\n]/g, '')

const calleeName = node => {
  const callee = node.expression
  if (ts.isIdentifier(callee)) return callee.text
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : ''
}

/** `any` JSX makes a component a view; `intrinsic` JSX is an element only a page can draw. */
function jsxIn(node) {
  const found = { any: false, intrinsic: false }
  const visit = child => {
    if (ts.isJsxOpeningLikeElement(child)) {
      found.any = true
      if (ts.isIdentifier(child.tagName) && /^[a-z]/.test(child.tagName.text)) found.intrinsic = true
    }
    if (ts.isJsxFragment(child)) found.any = true
    ts.forEachChild(child, visit)
  }
  visit(node)
  return found
}

function isView(name, node) {
  if (!name || !/^[A-Z]/.test(name)) return false
  const jsx = jsxIn(node)
  return KEPT.test(name) ? jsx.intrinsic : jsx.any
}

const isComponentValue = node => ts.isArrowFunction(node) || ts.isFunctionExpression(node)
  || (ts.isCallExpression(node) && ['memo', 'forwardRef', 'lazyDoorway'].includes(calleeName(node)))
  || ((ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node))
    && isComponentValue(node.expression))

/** An initializer that can be dropped when nothing reads it. */
function isPure(node) {
  if (!node) return true
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isIdentifier(node)
    || ts.isLiteralExpression(node) || ts.isNoSubstitutionTemplateLiteral(node)
    || LITERAL_KEYWORDS.has(node.kind)) return true
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)
    || ts.isPrefixUnaryExpression(node)) return isPure(node.expression ?? node.operand)
  if (ts.isArrayLiteralExpression(node)) return node.elements.every(isPure)
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.every(property => ts.isMethodDeclaration(property)
      || ts.isShorthandPropertyAssignment(property)
      || (ts.isPropertyAssignment(property) && isPure(property.initializer)))
  }
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return true
  if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
    return PURE_CALLS.has(calleeName(node)) && (node.arguments ?? []).every(isPure)
  }
  return false
}

/** Names a statement reads as values. Types are erased later, so they keep nothing alive. */
function namesIn(node, names = new Set()) {
  const visit = child => {
    if (ts.isInterfaceDeclaration(child) || ts.isTypeAliasDeclaration(child)) return
    if (ts.isTypeNode(child) && !ts.isExpressionWithTypeArguments(child)) return
    if (ts.isIdentifier(child)) names.add(child.text)
    ts.forEachChild(child, visit)
  }
  visit(node)
  return names
}

const isExported = node => Boolean(ts.getModifiers(node)?.some(item => item.kind === ts.SyntaxKind.ExportKeyword))

function bindingNames(name, out = []) {
  if (ts.isIdentifier(name)) out.push(name.text)
  else for (const element of name.elements) if (ts.isBindingElement(element)) bindingNames(element.name, out)
  return out
}

/**
 * Splits the file into the pieces that live or die on their own. Each variable declaration is a piece
 * because one `const` statement can hold a hook and a component.
 */
function piecesOf(file, stub) {
  const pieces = []
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) continue
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      const name = statement.name?.text
      const isDefault = Boolean(ts.getModifiers(statement)?.some(item => item.kind === ts.SyntaxKind.DefaultKeyword))
      const view = isView(name ?? (isDefault ? 'Default' : undefined), statement)
      if (view) stub(statement, name ?? 'default', isDefault)
      pieces.push({ node: statement, names: name ? [name] : [], root: isExported(statement),
        reads: view ? new Set() : namesIn(statement), pure: true })
      continue
    }
    if (ts.isVariableStatement(statement)) {
      const { declarations } = statement.declarationList
      const reads = new Set()
      for (const declaration of declarations) {
        const { initializer } = declaration
        const name = ts.isIdentifier(declaration.name) ? declaration.name.text : undefined
        if (initializer && isComponentValue(initializer) && isView(name, initializer)) stub(initializer, name, false)
        else namesIn(declaration, reads)
      }
      pieces.push({ node: statement, names: declarations.flatMap(item => bindingNames(item.name)),
        root: isExported(statement), reads, pure: declarations.every(item => isPure(item.initializer)) })
      continue
    }
    const typeOnly = ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
    const reads = typeOnly ? new Set() : namesIn(statement)
    pieces.push({ node: statement, names: [], root: true, reads, pure: false })
  }
  return pieces
}

function importEdits(file, live) {
  const edits = []
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const clause = statement.importClause
    if (!clause) {
      if (/\.css$/.test(statement.moduleSpecifier.text)) edits.push([statement.getStart(file), statement.end, ''])
      continue
    }
    if (clause.isTypeOnly) continue
    const named = clause.namedBindings
    const elements = named && ts.isNamedImports(named) ? named.elements : []
    const kept = elements.filter(item => !item.isTypeOnly && live.has(item.name.text))
    const keepsDefault = Boolean(clause.name && live.has(clause.name.text))
    const keepsAll = Boolean(named && ts.isNamespaceImport(named) && live.has(named.name.text))
    if (!keepsDefault && !keepsAll && kept.length === 0) {
      edits.push([statement.getStart(file), statement.end, ''])
      continue
    }
    if (keepsAll || (kept.length === elements.length && (keepsDefault || !clause.name))) continue
    const parts = []
    if (keepsDefault) parts.push(clause.name.text)
    if (kept.length) parts.push(`{ ${kept.map(item => item.getText(file)).join(', ')} }`)
    edits.push([clause.getStart(file), clause.end, parts.join(', ')])
  }
  return edits
}

/** `true` for source whose components are drawn by the web app only. Metro names files from `mobile/`. */
const holdsViews = filename => /(?:^|[/\\])admin[/\\]src[/\\].*\.tsx$/.test(filename)
  && !/(?:^|[/\\])admin[/\\]src[/\\]pages[/\\]admin[/\\]native-admin[/\\]/.test(filename)

function cutViews(source, filename) {
  if (!holdsViews(filename)) return source
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const edits = []
  const replace = (start, end, text) => edits.push([start, end, text])
  const label = filename.replace(/^(?:.*[/\\])?admin[/\\]src[/\\]/, '').replaceAll('\\', '/')
  const refusal = name => {
    const message = JSON.stringify(`${label}: ${name} is a web view and has no native form`)
    return `{ throw new Error(${message}) }`
  }
  const pieces = piecesOf(file, (node, name, isDefault) => {
    const start = node.getStart(file)
    const prefix = ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)
      ? `${isExported(node) ? 'export ' : ''}${isDefault ? 'default ' : ''}function ${isDefault && name === 'default'
        ? '' : name}() `
      : '() => '
    replace(start, node.end, prefix + refusal(name))
  })
  // Keep what the file exports or runs, then follow what those pieces read.
  const live = new Set()
  const kept = new Set()
  for (let grew = true; grew;) {
    grew = false
    for (const piece of pieces) {
      if (kept.has(piece) || !(piece.root || !piece.pure || piece.names.some(name => live.has(name)))) continue
      kept.add(piece)
      for (const name of piece.reads) live.add(name)
      grew = true
    }
  }
  for (const piece of pieces) if (!kept.has(piece)) replace(piece.node.getStart(file), piece.node.end, '')
  edits.push(...importEdits(file, live))
  // A removed statement may contain a stubbed component; the outer edit wins.
  const outer = edits.sort((a, b) => a[0] - b[0] || b[1] - a[1])
    .filter((edit, index, all) => !all.slice(0, index).some(other => other[0] <= edit[0] && other[1] >= edit[1]))
  let result = ''
  let position = 0
  for (const [start, end, text] of outer) {
    result += source.slice(position, start) + text + blank(source.slice(start, end))
    position = end
  }
  return result + source.slice(position)
}

module.exports = { cutViews, holdsViews }
