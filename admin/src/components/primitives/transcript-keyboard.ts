import type { KeyboardEvent } from 'react'

const selector = 'a[href],summary,iframe,audio[controls],video[controls],[contenteditable]:not([contenteditable="false"]),button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex]:not([tabindex="-1"])'
const controls = (element: ParentNode) => [...element.querySelectorAll<HTMLElement>(selector)]
  .filter((node) => (node.tabIndex >= 0 || node.isContentEditable && node.getAttribute('tabindex') !== '-1')
    && !node.matches(':disabled') && node.getClientRects().length > 0 && !node.closest('[inert]'))

/** Tab walks logical rows even when the next row has not mounted yet. */
export const transcriptKeyDown = (event: KeyboardEvent<HTMLElement>, input: {
  count: number
  keyAt: (index: number) => string
  reveal: (index: number) => void
  retain: (key: string | null) => void
}) => {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
  const root = event.currentTarget
  const target = event.target as HTMLElement
  const row = target.closest<HTMLElement>('[data-transcript-index]')
  if (!row || !root.contains(row)) return
  const rowControls = controls(row)
  const direction = event.shiftKey ? -1 : 1
  if (target !== (direction === 1 ? rowControls.at(-1) : rowControls[0])) return
  const next = Number(row.dataset.transcriptIndex) + direction
  if (next < 0 || next >= input.count) return
  event.preventDefault()
  const advance = (index: number) => {
    if (!root.isConnected) return
    if (index < 0 || index >= input.count) {
      input.retain(null)
      const outside = controls(document).filter((node) => !root.contains(node))
      const candidates = outside.filter((node) => Boolean(root.compareDocumentPosition(node)
        & (direction === 1 ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING)))
      ;(direction === 1 ? candidates[0] : candidates.at(-1))?.focus({ preventScroll: true })
      return
    }
    input.retain(input.keyAt(index))
    input.reveal(index)
    requestAnimationFrame(() => {
      const mounted = root.querySelector<HTMLElement>(`:scope > [data-transcript-index="${index}"]`)
      if (!mounted) return
      const focusable = controls(mounted)
      const control = direction === 1 ? focusable[0] : focusable.at(-1)
      if (control) control.focus({ preventScroll: true })
      else advance(index + direction)
    })
  }
  advance(next)
}
