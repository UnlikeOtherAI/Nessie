import path from 'node:path'
import ts from 'typescript'

const parse = (source, file = 'router.tsx') => {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  if (tree.parseDiagnostics.length) throw new Error(`Invalid route syntax in ${file}`)
  return tree
}
const join = (parent, child) => child.startsWith('/') || !parent ? child : `${parent === '/' ? '' : parent}/${child}`
const propertyName = (node) => ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : undefined
const literalPath = (node) => {
  if (!ts.isStringLiteral(node) && !ts.isNoSubstitutionTemplateLiteral(node)) {
    throw new Error('Route path must be a static string literal')
  }
  return node.text
}

/** Isolated parser seam: reject dynamic/computed path declarations instead of omitting them. */
export const collectRouterPaths = (source) => {
  const paths = []
  const visit = (node, parent = '') => {
    if (ts.isObjectLiteralExpression(node)) {
      const path = node.properties.find((p) => p.name && propertyName(p.name) === 'path')
      let own = parent
      if (path) {
        if (!ts.isPropertyAssignment(path)) throw new Error('Unsupported route path declaration')
        own = join(parent, literalPath(path.initializer))
        paths.push(own)
      }
      for (const prop of node.properties) {
        if (prop.name && ts.isComputedPropertyName(prop.name)) throw new Error('Computed route properties are unsupported')
        if (ts.isPropertyAssignment(prop) && propertyName(prop.name) === 'children') visit(prop.initializer, own)
      }
      return
    }
    ts.forEachChild(node, (child) => visit(child, parent))
  }
  visit(parse(source))
  return paths
}

/** Follow the actual createBrowserRouter composition; the explicit manifest must match it. */
export const collectComposedRouterPaths = (read, manifest) => {
  const seen = new Set()
  const paths = []
  const load = (file) => {
    if (!manifest.includes(file)) throw new Error(`Composed route module missing from manifest: ${file}`)
    seen.add(file)
    return parse(read(file), file)
  }
  const root = manifest[0]
  const tree = load(root)
  const walkArray = (array, file, source, parent = '') => {
    if (!ts.isArrayLiteralExpression(array)) throw new Error(`Route children must be an explicit array in ${file}`)
    for (const item of array.elements) {
      if (ts.isSpreadElement(item)) {
        const call = item.expression
        if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) {
          throw new Error(`Unsupported route composition in ${file}`)
        }
        const binding = source.statements.filter(ts.isImportDeclaration).flatMap((decl) => {
          const bindings = decl.importClause?.namedBindings
          return bindings && ts.isNamedImports(bindings)
            ? bindings.elements.map((symbol) => ({ decl, symbol })) : []
        }).find(({ symbol }) => symbol.name.text === call.expression.text)
        if (!binding || !ts.isStringLiteral(binding.decl.moduleSpecifier)) {
          throw new Error(`Route factory must be an explicitly imported module in ${file}`)
        }
        const spec = binding.decl.moduleSpecifier.text
        if (!spec.startsWith('.')) throw new Error('Route factories must be local declared modules')
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) + '.tsx'
        if (seen.has(target)) throw new Error(`Repeated or cyclic route module: ${target}`)
        const targetSource = load(target)
        const name = (binding.symbol.propertyName ?? binding.symbol.name).text
        let body
        for (const statement of targetSource.statements) {
          if (!ts.isVariableStatement(statement)) continue
          const declaration = statement.declarationList.declarations.find((d) => d.name.getText(targetSource) === name)
          if (declaration?.initializer && ts.isArrowFunction(declaration.initializer)) body = declaration.initializer.body
        }
        if (!body) throw new Error(`Unsupported route factory ${name} in ${target}`)
        walkArray(body, target, targetSource, parent)
        continue
      }
      if (!ts.isObjectLiteralExpression(item)) throw new Error(`Route must be an explicit object in ${file}`)
      let own = parent
      let children
      for (const property of item.properties) {
        if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name)) {
          throw new Error(`Unsupported route property in ${file}`)
        }
        const name = propertyName(property.name)
        if (name === 'path') { own = join(parent, literalPath(property.initializer)); paths.push(own) }
        if (name === 'children') children = property.initializer
      }
      if (children) walkArray(children, file, source, own)
    }
  }
  let composition
  const find = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'createBrowserRouter') {
      if (composition) throw new Error('Multiple router roots are unsupported')
      composition = node.arguments[0]
    }
    ts.forEachChild(node, find)
  }
  find(tree)
  if (!composition) throw new Error('No createBrowserRouter composition found')
  walkArray(composition, root, tree)
  const stale = manifest.filter((file) => !seen.has(file))
  if (stale.length) throw new Error(`Uncomposed modules in route manifest: ${stale.join(', ')}`)
  return paths
}
