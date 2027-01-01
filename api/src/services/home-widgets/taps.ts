import {
  HOME_WIDGET_SIZES, homeWidgetNodeParts, homeWidgetPlaceProblem, type HomeWidgetContent, type HomeWidgetDesign,
  type HomeWidgetNode,
} from '@nessie/schemas'

type Tap = { link: string; at: string; list?: string }

const tapsIn = (node: HomeWidgetNode, at: string, list?: string): Tap[] => [
  ...(node.link ? [{ link: node.link, at, ...(list ? { list } : {}) }] : []),
  ...(node.type === 'list'
    ? [...tapsIn(node.row, `${at}/row`, node.source), ...(node.empty ? tapsIn(node.empty, `${at}/empty`, list) : [])]
    : homeWidgetNodeParts(node).flatMap((part, index) => tapsIn(part, `${at}/children/${index}`, list))),
]

/** The values a link that is one whole value has now, or in the sample when nothing was read. */
const valuesOf = ({ link, list }: Tap, design: HomeWidgetDesign, content: HomeWidgetContent): unknown[] => {
  const [, source = '', key = ''] = /^\{\{\s*(\w+)\.(\w+)\s*\}\}$/.exec(link) ?? []
  const from = source === 'row' ? list ?? '' : source
  const read = [content.sources[from], design.sample[from]].find(held => held && !('error' in held && held.error)
    && (source === 'row' ? held.rows?.length : held.values?.[key] !== undefined))
  return source === 'row' ? read?.rows?.map(row => row[key]) ?? [] : [read?.values?.[key]]
}

/**
 * Taps that lead nowhere. The schema checks how a link is written, and stays lenient about the page so that a design
 * kept for years still opens; the designer is held to the pages there are now.
 */
export const homeWidgetTapProblems = (design: HomeWidgetDesign, content: HomeWidgetContent): string[] => {
  const taps = [...(design.link ? [{ link: design.link, at: '/link' }] : []),
    ...HOME_WIDGET_SIZES.flatMap(size => {
      const layout = design.layouts[size]
      return layout ? tapsIn(layout, `/layouts/${size}`) : []
    })]
  return taps.flatMap(tap => {
    if (tap.link.startsWith('/')) {
      const problem = homeWidgetPlaceProblem(tap.link)
      return problem ? [`${tap.at}: ${problem}`] : []
    }
    const wrong = valuesOf(tap, design, content).find(value => value !== null && value !== undefined && value !== ''
      && !/^(?:\/(?!\/)|https:\/\/)/.test(String(value)))
    return wrong === undefined ? []
      : [`${tap.at}: ${tap.link} is ${JSON.stringify(wrong)}, which is no address. Write the path around it.`]
  }).slice(0, 12)
}
