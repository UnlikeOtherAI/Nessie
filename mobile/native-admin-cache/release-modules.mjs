import { parse } from 'acorn'

/** Link only syntax nodes: source text, regexes and unrelated strings retain their meaning. */
export const linkReleaseModule = (source, path, resolve, moduleId) => {
  if (!/\b(?:import|export)\b/.test(source)) return { source, dependencies: [] }
  const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true })
  const changes = []
  const dependencies = []
  const replace = (node, text) => changes.push({ start: node.start, end: node.end, text })
  const walk = (node, skip) => {
    for (const key in node) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue
      const value = node[key]
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const item = value[i]
          if (item && typeof item === 'object' && typeof item.type === 'string' && item !== skip) visit(item)
        }
      } else if (value && typeof value === 'object' && typeof value.type === 'string' && value !== skip) {
        visit(value)
      }
    }
  }
  const visit = (node) => {
    if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
      if (node.source) {
        const target = resolve(node.source.value, path)
        if (target) {
          dependencies.push(target)
          replace(node.source, JSON.stringify(moduleId(target)))
        }
      }
      walk(node, node.source)
      return
    }
    if (node.type === 'ImportExpression') {
      changes.push({ start: node.start, end: node.source.start,
        text: 'globalThis.__nessieRelease.import(' })
      changes.push({ start: node.source.end, end: node.source.end, text: ',' + JSON.stringify(path) })
      visit(node.source)
      if (node.options) visit(node.options)
      return
    }
    if (node.type === 'MetaProperty' && node.meta.name === 'import') {
      replace(node, 'globalThis.__nessieRelease.meta(' + JSON.stringify(path) + ')')
      return
    }
    walk(node, null)
  }
  visit(tree)
  let result = source
  for (const edit of changes.sort((a, b) => b.start - a.start || b.end - a.end)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end)
  }
  return { source: result, dependencies }
}
