import { parse } from 'acorn'

const children = (node) => Object.values(node).flatMap(value => Array.isArray(value) ? value : [value])
  .filter(value => value && typeof value === 'object' && typeof value.type === 'string')

/** Link only syntax nodes: source text, regexes and unrelated strings retain their meaning. */
export const linkReleaseModule = (source, path, resolve, moduleId) => {
  const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true })
  const changes = []
  const dependencies = []
  const replace = (node, text) => changes.push({ start: node.start, end: node.end, text })
  const visit = (node, parent) => {
    if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
      if (node.source) {
        const target = resolve(node.source.value, path)
        if (target) {
          dependencies.push(target)
          replace(node.source, JSON.stringify(moduleId(target)))
        }
      }
      for (const child of children(node)) if (child !== node.source) visit(child, node)
      return
    }
    if (node.type === 'ImportExpression') {
      changes.push({ start: node.start, end: node.source.start,
        text: 'globalThis.__nessieRelease.import(' })
      changes.push({ start: node.source.end, end: node.source.end, text: ',' + JSON.stringify(path) })
      visit(node.source, node)
      if (node.options) visit(node.options, node)
      return
    }
    if (node.type === 'MetaProperty' && node.meta.name === 'import') {
      replace(node, 'globalThis.__nessieRelease.meta(' + JSON.stringify(path) + ')')
      return
    }
    for (const child of children(node)) visit(child, node)
  }
  visit(tree)
  let result = source
  for (const edit of changes.sort((a, b) => b.start - a.start || b.end - a.end)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end)
  }
  return { source: result, dependencies }
}
