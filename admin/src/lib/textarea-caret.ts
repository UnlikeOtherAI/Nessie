/** A caret's box on screen, in viewport coordinates. */
export type CaretRect = { top: number; bottom: number; left: number; right: number }

/** Everything that decides where a textarea's text wraps. */
const LAYOUT = [
  'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight',
  'textTransform', 'wordSpacing', 'tabSize', 'whiteSpace', 'overflowWrap', 'wordBreak',
] as const

/**
 * Where a position in a textarea sits on screen, for a list that hangs off
 * the line being typed. A textarea has no range geometry of its own, so the
 * text before the position is laid out again in an unseen copy with the same
 * wrapping, and the copy's end is read.
 */
export const textareaCaretRect = (textarea: HTMLTextAreaElement, position: number): CaretRect => {
  const style = window.getComputedStyle(textarea)
  const mirror = document.createElement('div')
  for (const property of LAYOUT) mirror.style[property] = style[property]
  mirror.style.position = 'absolute'
  mirror.style.visibility = 'hidden'
  mirror.style.top = '0'
  mirror.style.left = '-9999px'
  mirror.style.overflow = 'hidden'
  mirror.textContent = textarea.value.slice(0, position)
  const marker = document.createElement('span')
  marker.textContent = '​'
  mirror.appendChild(marker)
  document.body.appendChild(mirror)
  const box = textarea.getBoundingClientRect()
  const top = box.top + parseFloat(style.borderTopWidth) + marker.offsetTop - textarea.scrollTop
  const left = box.left + parseFloat(style.borderLeftWidth) + marker.offsetLeft - textarea.scrollLeft
  const height = marker.offsetHeight || parseFloat(style.lineHeight) || 20
  mirror.remove()
  return { top, bottom: top + height, left, right: left }
}
