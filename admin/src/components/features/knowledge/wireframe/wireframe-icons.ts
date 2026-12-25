import { useEffect, useMemo, useState } from 'react'
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import type { RenderedWireframe } from './package-render'

/** The packs are large, so each loads with the first wireframe that has an icon from it. */
const PACKS = {
  'fa-brands': () => import('@fortawesome/free-brands-svg-icons'),
  'fa-regular': () => import('@fortawesome/free-regular-svg-icons'),
  'fa-solid': () => import('@fortawesome/free-solid-svg-icons'),
}
type Style = keyof typeof PACKS
type Pack = Readonly<Record<string, unknown>>
export type WireframeIcons = Partial<Record<Style, Pack>>

const GLYPH = /class="wf-icon-glyph (fa-(?:brands|regular|solid)) /g

const drawn = (pack: Pack, name: string): IconDefinition | undefined => {
  const words = name.split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('')
  return pack[`fa${words}`] as IconDefinition | undefined
}

/**
 * The engine names Font Awesome icons and leaves the drawing to that font,
 * which a sealed preview cannot load. The same drawings go in as pictures. A
 * name that is no icon gets a plain circle, so its place is still seen.
 */
export const drawWireframeIcons = (document: Document, icons: WireframeIcons): void => {
  for (const glyph of document.querySelectorAll('i.wf-icon-glyph')) {
    const [, style, name = ''] = glyph.classList
    const pack = icons[style as Style]
    const icon = pack && (drawn(pack, name.slice(3)) ?? (icons['fa-solid'] && drawn(icons['fa-solid'], 'circle')))
    if (!icon) continue
    const [width, height, , , path] = icon.icon
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    for (const [key, value] of Object.entries({ fill: 'currentColor', height: '1em', viewBox: `0 0 ${width} ${height}`, width: '1em' })) {
      svg.setAttribute(key, value)
    }
    for (const d of [path].flat()) svg.appendChild(document.createElementNS(svg.namespaceURI, 'path')).setAttribute('d', d)
    glyph.replaceChildren(svg)
  }
}

/** The packs this wireframe's icons come from, as they arrive. A pack that fails to load leaves its icons out. */
export const useWireframeIcons = (project: RenderedWireframe | null | undefined): WireframeIcons => {
  const [icons, setIcons] = useState<WireframeIcons>({})
  const needed = useMemo(() => [...new Set([...(project?.rendered.pages.values() ?? [])]
    .flatMap((html) => [...html.matchAll(GLYPH)].map(([, style]) => style!)))].sort().join(' '), [project])
  useEffect(() => {
    let left = false
    for (const style of needed.split(' ').filter(Boolean) as Style[]) {
      void PACKS[style]().then((pack) => {
        if (!left) setIcons((now) => now[style] ? now : { ...now, [style]: pack })
      }).catch(() => undefined)
    }
    return () => { left = true }
  }, [needed])
  return icons
}
