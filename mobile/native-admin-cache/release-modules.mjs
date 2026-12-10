import { parse } from 'acorn'

/** Link only syntax nodes: source text, regexes and unrelated strings retain their meaning. */
export const linkReleaseModule = (source, path, resolve, moduleId) => {
  if (!/\b(?:import|export)\b/.test(source)) return { source, dependencies: [], specifiers: [] }
  const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true })
  const changes = []
  const dependencies = []
  const replace = (node, text, specifier = null) => changes.push({ start: node.start, end: node.end, text, specifier })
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
          replace(node.source, JSON.stringify(moduleId(target)), target)
        }
      }
      walk(node, node.source)
      return
    }
    if (node.type === 'ImportExpression') {
      changes.push({ start: node.start, end: node.source.start,
        text: 'globalThis.__nessieRelease.import(', specifier: null })
      changes.push({ start: node.source.end, end: node.source.end, text: ',' + JSON.stringify(path), specifier: null })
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
  if (!changes.length) return { source, dependencies: [], specifiers: [] }
  changes.sort((a, b) => a.start - b.start || a.end - b.end)
  const parts = []
  const specifiers = []
  let cursor = 0
  let outLength = 0
  for (const edit of changes) {
    if (edit.start > cursor) {
      const slice = source.slice(cursor, edit.start)
      parts.push(slice)
      outLength += slice.length
    }
    const start = outLength
    parts.push(edit.text)
    outLength += edit.text.length
    if (edit.specifier) specifiers.push([start, outLength, edit.specifier])
    cursor = edit.end
  }
  if (cursor < source.length) parts.push(source.slice(cursor))
  return { source: parts.join(''), dependencies, specifiers }
}

/** Rewrite static import/export specifier spans in a pre-linked module using exact AST offsets. */
export const rewriteLinkedSpecifiers = (source, specifiers, mapTarget) => {
  if (!specifiers?.length) return source
  const parts = []
  let cursor = 0
  let changed = false
  for (const [start, end, target] of specifiers) {
    const replacement = mapTarget(target)
    if (replacement == null) continue
    changed = true
    if (start > cursor) parts.push(source.slice(cursor, start))
    parts.push(JSON.stringify(replacement))
    cursor = end
  }
  if (!changed) return source
  if (cursor < source.length) parts.push(source.slice(cursor))
  return parts.join('')
}
