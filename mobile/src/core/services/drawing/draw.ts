import type { DrawnBox, DrawnDocument } from '@nessie/mobile-ui'
import { looksOf } from './box-looks'
import { BoxMaker, type BoxHooks } from './boxes'
import type { Cascade } from './cascade'
import type { HtmlDocument } from './html'

export type Sheet = {
  document: HtmlDocument
  cascade: Cascade
  hooks: BoxHooks
  /** The width the page was designed for, where it was. */
  width?: number
  /** The height of its window. */
  window?: number
}

/** A document and its styles as boxes a phone can lay out and draw. */
export const draw = ({ document, cascade, hooks, width, window }: Sheet): DrawnDocument => {
  const maker = new BoxMaker(cascade, hooks)
  const whole = maker.styleOf(document.root, null)
  const style = maker.styleOf(document.body, whole)
  const body = maker.box(document.body, style, false)
  // What a page paints itself with covers the window, however short the page is.
  const ground = looksOf(whole).fill ?? body.fill
  if (ground === body.fill) delete body.fill
  const root: DrawnBox = maker.top.length + maker.bottom.length === 0
    ? body : { layout: 'block', children: [...maker.top, body, ...maker.bottom] }
  const layers = [...maker.layers].sort((one, two) => (one.box.depth ?? 0) - (two.box.depth ?? 0))
  return {
    root,
    ...(width === undefined ? {} : { width }),
    ...(window === undefined ? {} : { window }),
    ...(ground ? { fill: ground } : {}),
    ...(layers.length > 0 ? { layers } : {}),
  }
}
