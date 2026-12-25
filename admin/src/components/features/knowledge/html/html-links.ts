/**
 * Turns the drawn page to one of its parts, as its `:target`. Back belongs to
 * the app around the frame, so this leaves no step behind.
 */
export const turnToPart = (view: Window, hash: string): void =>
  view.location.replace(`${view.location.href.replace(/#.*$/s, '')}${hash}`)

/**
 * Goes where a link on the drawn page leads. The frame has no address of its
 * own, so a link the browser followed would take it off the page: a part of
 * the page is shown here, as its `:target` too, and any other address is
 * handed to `elsewhere`.
 */
export const followPageLink = (view: Window, href: string, elsewhere: (href: string) => void): void => {
  const link = href.trim()
  if (!link.startsWith('#')) return elsewhere(link)
  if (view.location.hash !== link) turnToPart(view, link)
  if (link === '#') return view.scrollTo(0, 0)
  // Pressed again, the address stays the same and the browser does nothing.
  const part = view.document.querySelector(':target')
  if (part) view.scrollTo(0, view.scrollY + part.getBoundingClientRect().top)
}

/** The part of the page that is only drawn once a link leads to it, with this element in it. */
export const hiddenPageOf = (element: Element): string | null => {
  const view = element.ownerDocument.defaultView
  if (!view || element.getClientRects().length > 0) return null
  let around: Element | null = element
  while (around && !(around.id && view.getComputedStyle(around).display === 'none')) around = around.parentElement
  return around?.id ?? null
}
