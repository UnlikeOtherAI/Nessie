/**
 * What a phone's own drawing code can draw (`packages/mobile-ui` → Vector), said
 * as a refusal a designer can act on. A drawing with a filter or a linked
 * picture would come out with a hole in it on the phone, so it is refused here
 * instead. It is also why a design can hold no script and load nothing.
 */
const REFUSED: readonly [RegExp, string][] = [
  [/<\s*(?:script|foreignObject|iframe|animate\w*|set)\b/i, 'Scripts, embedded pages and animation are not drawn.'],
  [/<\s*(?:image|use)\b[^>]*(?:https?:|data:)/i, 'A drawing cannot load a picture.'],
  [/<\s*image\b/i, 'A drawing cannot hold a picture. Use the background picture instead.'],
  [/<\s*(?:filter|fe[A-Z]\w*)\b|\bfilter\s*[:=]/i, 'Filters and blurs are not drawn. Use gradients and opacity.'],
  [/<\s*mask\b|\bmask\s*[:=]/i, 'Masks are not drawn. Use a clipPath.'],
  [/<\s*pattern\b/i, 'Patterns are not drawn. Repeat the shapes.'],
  [/<\s*(?:text|tspan|textPath)\b/i, 'Write words as text parts of the layout, not inside a drawing.'],
  [/<!(?:DOCTYPE|ENTITY)/i, 'Leave out the document type.'],
]

/** Why a phone cannot draw this, or null. */
export const homeWidgetSvgProblem = (svg: string): string | null => {
  const text = svg.trim()
  if (!/^<svg[\s>]/i.test(text) || !/<\/svg>$/i.test(text)) return 'A drawing is one <svg> element.'
  const root = text.slice(0, text.indexOf('>') + 1)
  if (!/\bviewBox\s*=\s*["'][\d.\s,+-]+["']/.test(root)) return 'The drawing needs a viewBox so it can stretch.'
  for (const [pattern, problem] of REFUSED) if (pattern.test(text)) return problem
  return null
}
