import { colorOf } from './box-looks'
import type { BoxMaker } from './boxes'
import type { Style } from './cascade'
import type { HtmlElement } from './html'

/** What a stylesheet may say about a shape, which the drawing's own reader takes as attributes. */
const PAINTS = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap',
  'stroke-linejoin', 'fill-opacity', 'stroke-opacity', 'fill-rule', 'opacity', 'stop-color', 'stop-opacity',
  'font-size', 'font-weight', 'font-family', 'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing',
  'transform', 'visibility', 'clip-path']

const LEFT_OUT = new Set(['script', 'style', 'foreignobject', 'animate', 'animatetransform', 'animatemotion', 'set'])

const escaped = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The markup of a drawing with every colour and width its stylesheet gives it written into the shapes. */
export const drawingOf = (root: HtmlElement, style: Style, maker: BoxMaker): string => {
  const write = (element: HtmlElement, own: Style): string => {
    const color = colorOf(own)
    const attributes = new Map(element.attributes)
    for (const name of ['style', 'class', ...(element === root ? ['width', 'height'] : [])]) attributes.delete(name)
    for (const [name, value] of attributes) if (name.startsWith('on')) attributes.delete(name)
      else if (/currentcolor|var\(/i.test(value)) attributes.set(name, own.fill(value).replace(/currentcolor/gi, color))
    for (const name of PAINTS) {
      const value = own.own(name)
      // The place and size of the whole drawing are those of its box.
      if (value === undefined || (element === root && (name === 'opacity' || name === 'transform'))) continue
      const paint = value.replace(/currentcolor/gi, color)
      attributes.set(name, name === 'font-size' ? String(own.font / own.measure.scale) : paint)
    }
    if (element === root && !attributes.has('xmlns')) attributes.set('xmlns', 'http://www.w3.org/2000/svg')
    const words = [...attributes].map(([name, value]) => ` ${name}="${escaped(value)}"`).join('')
    const inside = element.children.map(child => {
      if (child.kind === 'text') return escaped(child.text)
      if (LEFT_OUT.has(child.tag.toLowerCase())) return ''
      const next = maker.styleOf(child, own)
      return next.own('display') === 'none' ? '' : write(child, next)
    }).join('')
    return inside ? `<${element.tag}${words}>${inside}</${element.tag}>` : `<${element.tag}${words}/>`
  }
  return write(root, style)
}
