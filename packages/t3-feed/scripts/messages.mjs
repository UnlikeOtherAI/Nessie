/** Finds the messages a set of T3 files can say, and what T3's own catalogues call them in other languages. */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const ts = createRequire(import.meta.url)('typescript')
const LOCALES = ['de', 'es', 'fr']

/** The same shape `stand-ins.ts` builds at run time and T3's catalogues store. */
const shape = (template) => {
  if (ts.isNoSubstitutionTemplateLiteral(template)) return template.text
  const parts = template.head.text ? [template.head.text] : []
  for (const { expression, literal } of template.templateSpans) {
    parts.push(value(expression))
    if (literal.text) parts.push(literal.text)
  }
  return parts
}
const nameOf = (property) => (property.name ?? property).text ?? ''
const value = (node) => {
  if (ts.isObjectLiteralExpression(node) && node.properties[0]) return [nameOf(node.properties[0])]
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['plural', 'select'].includes(node.expression.text)) {
    const [counted, options] = node.arguments
    const choices = Object.fromEntries(options.properties.filter(ts.isPropertyAssignment).map((option) => {
      const said = option.initializer
      return [nameOf(option), ts.isTaggedTemplateExpression(said) ? shape(said.template) : said.text]
    }))
    return [nameOf(counted.properties[0]), node.expression.text, choices]
  }
  return ['?']
}
const isMsg = (node) => (ts.isIdentifier(node) ? node.text === 'msg'
  : ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'msg')

const inFile = (path) => {
  const found = []
  const visit = (node) => {
    if (ts.isTaggedTemplateExpression(node) && isMsg(node.tag)) found.push(shape(node.template))
    else if (ts.isCallExpression(node) && isMsg(node.expression) && node.arguments[0]
      && ts.isStringLiteralLike(node.arguments[0])) found.push(node.arguments[0].text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true))
  return found
}

/** Every piece of literal text in one message. */
const textsOf = (node) => (typeof node === 'string' ? [node] : !Array.isArray(node) || node.length === 1 ? []
  : node[1] === 'plural' || node[1] === 'select' ? Object.values(node[2]).flatMap(textsOf)
    : node.flatMap((part) => textsOf(part)))

/** `module` is the extracted code: a message whose function was dropped is not worth translating. */
export const messagesIn = (checkout, files, module) => {
  const kept = (source) => textsOf(source).every((text) => (
    module.includes(text) || module.includes(JSON.stringify(text).slice(1, -1))))
  const said = new Map()
  for (const file of files.filter((path) => path.endsWith('.ts'))) {
    for (const source of inFile(resolve(checkout, file))) if (kept(source)) said.set(JSON.stringify(source), source)
  }
  const catalogue = (locale) => JSON.parse(
    readFileSync(join(checkout, `apps/mobile/src/i18n/translations/${locale}.json`), 'utf8'))
  const keys = new Map()
  const sorted = (node) => (Array.isArray(node) ? node.map(sorted) : node && typeof node === 'object'
    ? Object.fromEntries(Object.entries(node).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, x]) => [key, sorted(x)]))
    : node)
  const bySorted = new Map([...said].map(([text, source]) => [JSON.stringify(sorted(source)), text]))
  for (const [key, source] of Object.entries(catalogue('en'))) {
    const text = bySorted.get(JSON.stringify(sorted(source)))
    if (text && !keys.has(text)) keys.set(text, key)
  }
  const missing = [...said.keys()].filter((text) => !keys.has(text))
  const words = Object.fromEntries(LOCALES.map((locale) => {
    const table = catalogue(locale)
    return [locale, Object.fromEntries([...keys].filter(([, key]) => table[key] !== undefined)
      .map(([text, key]) => [text, table[key]]))]
  }))
  return { missing, words, english: [...said.keys()].sort() }
}
