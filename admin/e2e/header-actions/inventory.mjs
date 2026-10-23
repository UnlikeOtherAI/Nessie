// Static inventory: conditional branches are candidates, not runtime reachability proof.
import ts from 'typescript'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const root = resolve(process.argv[2] || '.')
const files = []
const walk = async (directory) => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) await walk(path)
    else if (/\.tsx?$/.test(entry.name)) files.push(path)
  }
}
await walk(resolve(root, 'admin/src'))
const groups = []
for (const path of files) {
  const text = await readFile(path, 'utf8')
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const field = (node, name) => node.properties.find((property) =>
    ts.isPropertyAssignment(property) && property.name.getText(source).replaceAll(/["']/g, '') === name)?.initializer
  const literal = (node) => node && (ts.isStringLiteral(node) || ts.isNumericLiteral(node)
    || node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword)
    ? (ts.isStringLiteral(node) ? node.text : node.getText(source)) : undefined
  const action = (node) => {
    if (!ts.isObjectLiteralExpression(node)) return []
    const id = literal(field(node, 'id'))
    const priority = literal(field(node, 'priority'))
    if (!id || priority === undefined) return []
    return [{ id, priority: Number(priority), primary: literal(field(node, 'primary')) === 'true',
      collapse: literal(field(node, 'collapse')),
      line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 }]
  }
  const flatten = (node) => {
    if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(flatten)
    if (ts.isSpreadElement(node) || ts.isParenthesizedExpression(node)) return flatten(node.expression)
    if (ts.isConditionalExpression(node)) return [...flatten(node.whenTrue), ...flatten(node.whenFalse)]
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return flatten(node.expression)
    return action(node)
  }
  const visit = (node) => {
    if (ts.isArrayLiteralExpression(node)) {
      const actions = flatten(node)
      if (actions.length > 1) {
        let parent = node.parent
        let nested = false
        while (parent && !ts.isFunctionLike(parent) && !ts.isJsxElement(parent)) {
          if (ts.isArrayLiteralExpression(parent) && flatten(parent).length > 1) nested = true
          parent = parent.parent
        }
        const sorted = actions.slice().sort((a, b) => Number(b.primary) - Number(a.primary)
          || Number(b.collapse === 'never') - Number(a.collapse === 'never') || b.priority - a.priority)
        if (!nested && sorted.some((row, index) => row !== actions[index])) {
          groups.push({ path: path.slice(root.length + 1).replaceAll('\\', '/'),
            line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
            actions, ranked: sorted.map((row) => row.id) })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}
console.log(JSON.stringify(groups, null, 2))
