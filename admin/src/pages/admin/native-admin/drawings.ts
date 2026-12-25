import { useEffect, useState } from 'react'
import type { AdminDrawing } from '../../../lib/native-admin-presentation'
import { readNativeShellInfo } from '../../../lib/native-shell'

/** An installed app that opens these screens in its web page has no painter, so the page paints for it. */
export const appDrawsPictures = (): boolean => readNativeShellInfo()?.drawsPictures === true

/** The theme picker's palette. Without the last colour the whole tile is the rail's. */
export const paletteDrawing = (colors?: readonly (string | undefined)[]): AdminDrawing | undefined => {
  const [rail, accent = rail, text = rail, surface = rail] = colors ?? []
  if (!rail || !accent || !text || !surface) return
  return { size: 64, layers: [
    { x: 0, y: 0, width: 64, height: 64, fill: rail },
    { x: 20, y: 0, width: 44, height: 64, fill: surface },
    { x: 26, y: 18, width: 26, height: 4, fill: text },
    { x: 26, y: 26, width: 16, height: 4, fill: text },
    { x: 26, y: 36, width: 24, height: 10, fill: accent },
  ] }
}

function paint(drawing: AdminDrawing, images: ReadonlyMap<string, HTMLImageElement>) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = drawing.size
  const pen = canvas.getContext('2d')
  if (!pen) return
  for (const layer of drawing.layers) {
    if ('fill' in layer) {
      pen.fillStyle = layer.fill
      pen.fillRect(layer.x, layer.y, layer.width, layer.height)
      continue
    }
    const image = images.get(layer.image)
    if (!image) return
    const scale = Math.min(layer.width / image.naturalWidth, layer.height / image.naturalHeight)
    const width = image.naturalWidth * scale
    const height = image.naturalHeight * scale
    pen.drawImage(image, layer.x + (layer.width - width) / 2, layer.y + (layer.height - height) / 2, width, height)
  }
  return canvas.toDataURL('image/png')
}

type RowPicture = { avatar?: boolean; portrait?: string; drawing?: AdminDrawing }

/** The same palette in a list row's small picture. */
export function swatch(colors?: readonly (string | undefined)[]): RowPicture {
  const drawing = paletteDrawing(colors)
  if (!drawing) return {}
  if (appDrawsPictures()) return { avatar: true, drawing }
  const portrait = paint(drawing, new Map())
  return { avatar: !!portrait, portrait }
}

async function paintWithImages(drawing: AdminDrawing) {
  const images = new Map<string, HTMLImageElement>()
  for (const layer of drawing.layers) {
    if (!('image' in layer)) continue
    const image = new Image()
    image.src = layer.image
    await image.decode()
    images.set(layer.image, image)
  }
  return paint(drawing, images)
}

/** One picture for a list row or a preview: an instruction to the app, or finished bytes for an older one. */
export type PaintedPicture = { drawing: AdminDrawing; portrait?: undefined } | { portrait: string; drawing?: undefined }

/** Drawings that hold images, by name. One that cannot be read is left out, as the picker does without it. */
export function usePaintedPictures(
  drawings: Readonly<Record<string, AdminDrawing>> | null,
): Readonly<Record<string, PaintedPicture>> {
  const native = appDrawsPictures()
  const [painted, show] = useState<{ drawings: typeof drawings; pictures: Record<string, PaintedPicture> }>()
  useEffect(() => {
    if (native || !drawings) return
    let active = true
    void Promise.all(Object.entries(drawings).map(async ([id, drawing]) => {
      const portrait = await paintWithImages(drawing).catch(() => undefined)
      return [id, portrait] as const
    })).then(entries => {
      if (!active) return
      const pictures: Record<string, PaintedPicture> = {}
      for (const [id, portrait] of entries) if (portrait) pictures[id] = { portrait }
      show({ drawings, pictures })
    })
    return () => { active = false }
  }, [native, drawings])
  if (!drawings) return {}
  if (native) {
    return Object.fromEntries(Object.entries(drawings).map(([id, drawing]): [string, PaintedPicture] =>
      [id, { drawing }]))
  }
  return painted && painted.drawings === drawings ? painted.pictures : {}
}
