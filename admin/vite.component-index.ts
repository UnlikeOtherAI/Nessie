import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

const moduleId = 'virtual:admin-component-index'

type Definition = { name: string; file: string; line: number }
type TypeScript = typeof import('typescript')
type Inspect = (entry: Definition, body: import('typescript').Node, source: import('typescript').SourceFile) => void

export const scanComponents = (root: string, ts: TypeScript, watch?: (file: string) => void, inspect?: Inspect) => {
  const entries: Definition[] = []
  const visitDirectory = (directory: string) => {
    for (const entry of readdirSync(resolve(root, directory), { withFileTypes: true })) {
      const file = directory ? directory + '/' + entry.name : entry.name
      if (entry.isDirectory()) { visitDirectory(file); continue }
      if (!file.endsWith('.tsx')) continue
      const path = resolve(root, file)
      watch?.(path)
      const source = ts.createSourceFile(file, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
      const record = (name: import('typescript').Node | undefined, body: import('typescript').Node | undefined) => {
        if (!name || !body || !/^[A-Z][A-Za-z0-9]*$/.test(name.getText(source))) return
        const renders = (node: import('typescript').Node): boolean =>
          ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)
          || Boolean(ts.forEachChild(node, (child) => renders(child) || undefined))
        if (!renders(body)) return
        const entry = { name: name.getText(source), file,
          line: source.getLineAndCharacterOfPosition(name.getStart(source)).line + 1 }
        entries.push(entry)
        if (inspect && (ts.isArrowFunction(body) || ts.isFunctionExpression(body) || ts.isFunctionDeclaration(body)) && body.body) {
          inspect(entry, body.body, source)
        }
      }
      for (const node of source.statements) {
        if (ts.isVariableStatement(node)) {
          for (const item of node.declarationList.declarations) {
            if (item.initializer && (ts.isArrowFunction(item.initializer) || ts.isCallExpression(item.initializer)
              || ts.isFunctionExpression(item.initializer))) record(item.name, item.initializer)
          }
        } else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) record(node.name, node)
      }
    }
  }
  visitDirectory('')
  entries.sort((a, b) => a.name.localeCompare(b.name) || a.file.localeCompare(b.file))
  return entries
}

export const componentIndex = (root: string): Plugin => ({
  name: 'admin-component-index',
  resolveId: (id) => id === moduleId ? '\0' + moduleId : null,
  async load(id) {
    if (id !== '\0' + moduleId) return null
    const ts = await import('typescript')
    const entries = scanComponents(root, ts, (file) => this.addWatchFile(file))
    return 'export default ' + JSON.stringify(entries)
  },
})
