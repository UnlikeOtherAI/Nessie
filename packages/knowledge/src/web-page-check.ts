import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { hostedFontSlug, isNewsletterStockId, NEWSLETTER_HOSTED_FONT_FAMILIES } from '@nessie/schemas'
import { colourFaults, declaredValues, type ColourValues } from './web-page-colours.js'

type Element = DefaultTreeAdapterMap['element']

const MAX_FAULTS = 8
const FONT_SLUGS = new Map(NEWSLETTER_HOSTED_FONT_FAMILIES.map((family) => [hostedFontSlug(family), family]))
const HOSTED = new Set<string>(NEWSLETTER_HOSTED_FONT_FAMILIES)

const attribute = (element: Element, name: string): string | undefined =>
  element.attrs.find((item) => item.name === name)?.value
const wordsOf = (element: Element): string => element.childNodes.map((node) =>
  'value' in node ? node.value : 'childNodes' in node ? wordsOf(node as Element) : '').join('')

const elementsOf = (html: string): Element[] => {
  const found: Element[] = []
  const visit = (node: DefaultTreeAdapterMap['node']): void => {
    if ('attrs' in node) found.push(node)
    if ('childNodes' in node) for (const child of node.childNodes) visit(child)
  }
  visit(parse(html))
  return found
}

const fontFaults = (elements: readonly Element[], root: ColourValues): string[] => {
  const linked = elements.flatMap((element) => element.tagName === 'link'
    ? /\/newsletter-fonts\/([^/?#]+)\.css$/.exec(attribute(element, 'href') ?? '')?.[1] ?? [] : [])
  const missing = linked.filter((name) => !FONT_SLUGS.has(name)).map((name) => `There is no font file ${name}.css.`)
  const used = ['--head', '--text'].flatMap((name) => /^["']?([^"',]+)/.exec(root.get(name) ?? '')?.[1]?.trim() ?? [])
  const unlinked = [...new Set(used)].filter((family) => HOSTED.has(family) && !linked.includes(hostedFontSlug(family)))
    .map((family) => `${family} is used but not linked: link ${hostedFontSlug(family)}.css with {fonts} before it.`)
  return [...missing, ...unlinked]
}

const pictureFaults = (elements: readonly Element[]): string[] => {
  const named = elements.flatMap((element) =>
    /\/newsletter-stock\/(.+)\.jpg$/.exec(attribute(element, 'src') ?? '')?.[1] ?? [])
  const unknown = [...new Set(named)].filter((id) => !isNewsletterStockId(id))
    .map((id) => `There is no picture ${id}.jpg: a name is an industry and a file from the list.`)
  const twice = [...new Set(named.filter((id, index) => named.indexOf(id) !== index))]
    .map((id) => `The picture ${id}.jpg is on the page twice.`)
  const silent = elements.filter((element) => element.tagName === 'img' && attribute(element, 'alt') === undefined).length
  return [...unknown, ...twice, ...(silent ? [`${silent} of the pictures have no alt text.`] : [])]
}

const linkFaults = (elements: readonly Element[]): string[] => {
  const ids = new Set(elements.flatMap((element) => attribute(element, 'id') ?? []))
  const led = elements.flatMap((element) => element.tagName === 'a'
    ? /^#(.+)$/.exec(attribute(element, 'href')?.trim() ?? '')?.[1] ?? [] : [])
  return [...new Set(led)].filter((id) => id !== 'top' && !ids.has(id))
    .map((id) => `A link leads to #${id}, and nothing on the page has that id.`)
}

type Rule = readonly [name: string, body: string]
const BASE = '<style id="base">'
const PARTS = new Set(['*', 'body', 'section', '.wrap', '.bar', '.say', '.first', '.wide', '.split', '.row', '.tiles', '.lines'])

/** A new page that leaves the shared style out, or writes its parts again and loses how they fold on a phone. */
const baseFaults = (html: string, rules: readonly Rule[]): string[] => {
  if (!html.includes(BASE)) {
    return /class="[^"]*\bwrap\b/.test(html) ? [`The head has no ${BASE}</style>, so none of the parts is drawn. Add it, and `
      + 'after it a <style> with :root, .deep and .band, and the two font links.'] : []
  }
  const lays = /(?:^|[;\s])(?:display|padding|margin|max-width|width)[\w-]*\s*:/
  const again = [...new Set(rules.filter(([, body]) => lays.test(body))
    .flatMap(([name]) => name.split(',').map((one) => one.trim())).filter((name) => PARTS.has(name)))]
  return again.length ? [`The page’s own rules for ${again.join(', ')} undo how the page folds on a phone. Take them out.`] : []
}

const faultsOf = (html: string, isNew: boolean): string[] => {
  const elements = elementsOf(html)
  const css = elements.filter((element) => element.tagName === 'style' && attribute(element, 'id') !== 'base')
    .map(wordsOf).join('\n').replaceAll(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, name, body]): Rule => [name!.trim(), body!])
  const root = new Map(rules.filter(([name]) => name === ':root').flatMap(([, body]) => [...declaredValues(body)]))
  const inline = elements.flatMap((element): Rule[] => {
    const style = attribute(element, 'style')
    const name = attribute(element, 'id') ?? attribute(element, 'class')
    return style?.includes('--') ? [[`<${element.tagName}${name ? ` ${name}` : ''}>`, style]] : []
  })
  return [...new Set([
    ...(isNew ? baseFaults(html, rules) : []),
    ...[...rules, ...inline].flatMap(([name, body]) => colourFaults(name, declaredValues(body), root)),
    ...fontFaults(elements, root), ...pictureFaults(elements), ...linkFaults(elements),
  ])]
}

/**
 * What a visitor would trip over and the page's own text already shows: words
 * that cannot be read on their background, a font or picture that does not
 * exist, a link that leads nowhere, a page without its style. Colours are judged
 * by the names the Web Designer gives them (`--bg`, `--ink`, `--soft`,
 * `--accent`, `--on-accent`), wherever a rule or a section sets them.
 *
 * Only what this save brought: a fault that `before` had already may be the
 * way the person wants it.
 */
export const webPageFaults = (html: string, before: string): string[] => {
  const known = new Set(faultsOf(before, false))
  return faultsOf(html, !before.includes(BASE)).filter((fault) => !known.has(fault)).slice(0, MAX_FAULTS)
}
