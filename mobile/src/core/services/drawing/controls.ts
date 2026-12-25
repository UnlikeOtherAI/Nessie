import type { DrawnBox } from '@nessie/mobile-ui'
import { colorOf, lineOf, runOf } from './box-looks'
import type { BoxMaker } from './boxes'
import type { Style } from './cascade'
import type { HtmlElement } from './html'
import { drawingSize } from './pictures'
import { drawingOf } from './svg'

/** Elements that are drawn as a whole: pictures, fields, and what only a browser can play. */
export const REPLACED = new Set(['img', 'svg', 'input', 'textarea', 'select', 'meter', 'progress', 'video', 'audio',
  'canvas', 'iframe', 'object', 'embed', 'hr'])

const center = (children: DrawnBox[]): DrawnBox =>
  ({ layout: 'column', align: 'center', justify: 'center', children })

const wordsIn = (text: string, style: Style, extra: DrawnBox = {}): DrawnBox =>
  ({ runs: [{ text, ...runOf(style) }], line: lineOf(style), ...extra })

export const controlOf = (maker: BoxMaker, element: HtmlElement, style: Style, box: DrawnBox): DrawnBox => {
  switch (element.tag) {
    case 'img': return imageOf(maker, element, style, box)
    case 'svg': return drawingBox(element, style, box, maker)
    case 'input': return inputOf(maker, element, style, box)
    case 'textarea': return fieldOf(maker, element, style, box, element.text, Number(element.get('rows')) || 2)
    case 'select': return selectOf(element, style, box)
    case 'meter': case 'progress': return barOf(element, box)
    case 'hr': return { layout: 'block', silent: true }
    default: return standIn(maker, element, style, box)
  }
}

const imageOf = (maker: BoxMaker, element: HtmlElement, style: Style, box: DrawnBox): DrawnBox => {
  const alt = element.get('alt')?.trim()
  const means: DrawnBox = { ...(box.action ? {} : { role: 'image' }), ...(alt ? { label: alt } : { silent: true }) }
  const picture = maker.hooks.picture?.(element.get('src') ?? '')
  const size = (name: string) => Number(element.get(name)) || undefined
  if (!picture) {
    const known = box.width !== undefined || box.height !== undefined
    return {
      ...means, ...center(alt ? [wordsIn(alt, style, { words: 'center' })] : []), fill: box.fill ?? '#80808022',
      ...(known ? {} : { minWidth: size('width') ?? 48, minHeight: size('height') ?? 48 }),
    }
  }
  if ('svg' in picture) {
    const { width: across, height: down } = drawingSize(picture.svg)
    const natural = box.width === undefined && box.height === undefined
    const width = natural ? { width: across } : {}
    return { ...means, ...width, ratio: box.ratio ?? across / down, drawing: { svg: picture.svg } }
  }
  const fit = style.word('object-fit')
  const { key, width = size('width'), height = size('height') } = picture
  return {
    ...means,
    picture: { key, ...(fit === 'cover' || fit === 'contain' ? { fit } : {}), ...(width ? { width } : {}), ...(height ? { height } : {}) },
  }
}

const drawingBox = (element: HtmlElement, style: Style, box: DrawnBox, maker: BoxMaker): DrawnBox => {
  const label = box.label ?? element.elements.find(item => item.tag === 'title')?.text.trim()
  const means: DrawnBox = label ? { role: box.role ?? 'image', label } : box.action ? {} : { silent: true }
  const view = (element.get('viewBox') ?? '').split(/[\s,]+/).map(Number)
  const own = (name: string) => {
    const value = element.get(name)
    return value && /^[\d.]+(?:px)?$/.test(value) ? parseFloat(value) : undefined
  }
  const width = box.width ?? own('width')
  const height = box.height ?? own('height')
  const sized: DrawnBox = {}
  if (width !== undefined) sized.width = width
  if (height !== undefined) sized.height = height
  if (width === undefined && height === undefined) sized.width = { part: 1 }
  if ((width === undefined || height === undefined) && view.length === 4 && view[2]! > 0 && view[3]! > 0) {
    sized.ratio = view[2]! / view[3]!
  }
  const stretch = element.get('preserveAspectRatio')?.trim() === 'none' ? { stretch: true } : {}
  return { ...means, ...sized, drawing: { svg: drawingOf(element, style, maker), ...stretch } }
}

/** A line of words, or what the page would ask for in its place. */
const fieldOf = (
  maker: BoxMaker, element: HtmlElement, style: Style, box: DrawnBox, value: string, rows: number,
): DrawnBox => {
  const line = lineOf(style)
  const asked = element.get('placeholder') ?? ''
  const look = value ? style : maker.cascade.generated(element, 'placeholder', style) ?? style
  const pale = !value && look.own('color') === undefined ? '#757575' : undefined
  const words = value || asked || ' '
  const run = { text: words, ...runOf(look), ...(pale ? { color: pale } : {}) }
  const text: DrawnBox = { runs: [run], line, ...(rows > 1 ? {} : { single: true, cut: true }) }
  const chars = Number(element.get('size') ?? element.get('cols')) || 20
  return {
    layout: 'column', justify: rows > 1 ? 'start' : 'center', clips: true, children: [text],
    ...(box.width === undefined ? { minWidth: box.minWidth ?? chars * style.font * 0.5 } : {}),
    ...(box.height === undefined && rows > 1 ? { minHeight: box.minHeight ?? rows * line + 4 } : {}),
    role: 'field', label: box.label ?? ([element.get('title') ?? asked, value].filter(Boolean).join(': ') || undefined),
  }
}

const inputOf = (maker: BoxMaker, element: HtmlElement, style: Style, box: DrawnBox): DrawnBox => {
  const type = (element.get('type') ?? 'text').toLowerCase()
  const value = element.get('value') ?? ''
  if (type === 'submit' || type === 'button' || type === 'reset') {
    return { ...center([wordsIn(value || (type === 'reset' ? 'Reset' : 'Submit'), style, { single: true })]), role: 'button' }
  }
  if (type === 'checkbox' || type === 'radio') {
    if (!element.has('checked')) return { layout: 'block' }
    if (type === 'radio') {
      const dot: DrawnBox = { width: { part: 0.5 }, ratio: 1, corners: [99, 99, 99, 99], fill: '#2f6fd0' }
      return center([dot])
    }
    const svg = '<svg viewBox="0 0 12 12"><path d="M2.5 6.5L5 9L9.5 3.5" fill="none" stroke="#ffffff" stroke-width="2"/></svg>'
    return { ...center([{ drawing: { svg }, width: { part: 1 }, ratio: 1 }]), fill: '#2f6fd0', silent: undefined }
  }
  if (type === 'range') return barOf(element, box)
  if (type === 'color') return { layout: 'block', fill: /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000', height: box.height ?? 24 }
  if (type === 'image') return imageOf(maker, element, style, box)
  return fieldOf(maker, element, style, box, type === 'password' ? '•'.repeat(value.length) : value, 1)
}

const selectOf = (element: HtmlElement, style: Style, box: DrawnBox): DrawnBox => {
  const options = element.all(item => item.tag === 'option')
  const chosen = options.find(item => item.has('selected')) ?? options[0]
  const text = (item: HtmlElement) => (item.get('label') ?? item.text).trim()
  if (element.has('multiple')) {
    return { layout: 'block', role: 'field', children: options.map(item =>
      wordsIn(text(item), style, item.has('selected') ? { fill: '#2f6fd033' } : {})) }
  }
  return {
    layout: 'row', align: 'center', justify: 'between', gaps: [0, 6], role: 'field',
    label: box.label ?? (chosen ? text(chosen) : undefined),
    children: [wordsIn(chosen ? text(chosen) : ' ', style, { single: true, cut: true }),
      wordsIn('▾', style, { single: true, silent: true, shrink: 0 })],
  }
}

/** How far along something is. */
const barOf = (element: HtmlElement, box: DrawnBox): DrawnBox => {
  const number = (name: string, otherwise: number) => {
    const value = Number(element.get(name) ?? otherwise)
    return Number.isFinite(value) ? value : otherwise
  }
  const least = number('min', 0)
  const most = number('max', element.tag === 'input' ? 100 : 1)
  const part = Math.max(0, Math.min(1, (number('value', element.tag === 'input' ? (least + most) / 2 : least) - least) / (most - least || 1)))
  return {
    layout: 'row', align: 'stretch', fill: '#d1d5db', corners: [4, 4, 4, 4], clips: true, edges: undefined, padding: undefined,
    width: box.width ?? 160, height: box.height ?? 8, label: box.label ?? `${Math.round(part * 100)}%`,
    children: [{ layout: 'block', width: { part }, fill: '#2f6fd0' }],
  }
}

/** Something only a browser plays: its place, with its name. */
const standIn = (maker: BoxMaker, element: HtmlElement, style: Style, box: DrawnBox): DrawnBox => {
  const poster = element.get('poster')
  const picture = poster ? maker.hooks.picture?.(poster) : null
  const name = element.get('title') ?? element.get('aria-label') ?? element.get('src')?.split('/').pop() ?? element.tag
  const size: DrawnBox = { width: box.width ?? 300, height: box.height ?? (element.tag === 'audio' ? 48 : 150),
    maxWidth: box.maxWidth ?? { part: 1 } }
  if (picture && 'key' in picture) return { ...size, picture: { ...picture, fit: 'cover' }, role: 'image', label: name }
  const edge = { width: 1, color: colorOf(style), dashed: true }
  return { ...size, ...center([wordsIn(name || element.tag, style, { words: 'center' })]), edges: [edge, edge, edge, edge] }
}
