import { useMemo } from 'react'
import { View } from 'react-native'
import table from '../../tokens/marks.json'
import type { NessieIconSize } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { size as sizes } from '../theme/tokens.generated'
import { fillSpans, flattenPath } from './vectorPath'
import type { Outline, Point } from './vectorPath'

export type NessieMarkName = keyof typeof table

type Layer = { d: string; fill?: string; stroke?: string; width?: number; opacity?: number }
type Mark = { box: number[]; layers: Layer[] }

export const markNames = Object.keys(table) as NessieMarkName[]

const points: Record<NessieIconSize, number> = {
  sm: sizes.iconSm,
  md: sizes.iconMd,
  lg: sizes.iconLg,
  xl: sizes.iconXl,
  hero: sizes.iconHero,
}
const ROW = 0.5

const place = (outlines: Outline[], at: (point: Point) => Point): Outline[] =>
  outlines.map((outline) => ({ closed: outline.closed, points: outline.points.map(at) }))

function Stroke(props: { from: Point; to: Point; width: number; color: string; opacity: number }) {
  const { from, to, width } = props
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  return (
    <View
      style={{
        position: 'absolute',
        left: (from.x + to.x - length - width) / 2,
        top: (from.y + to.y - width) / 2,
        width: length + width,
        height: width,
        borderRadius: width / 2,
        backgroundColor: props.color,
        opacity: props.opacity,
        transform: [{ rotate: `${Math.atan2(to.y - from.y, to.x - from.x)}rad` }],
      }}
    />
  )
}

/**
 * A service's, network's or maker's own mark, drawn from path data the library holds. With `tint` the whole
 * mark takes that colour; without it each part keeps its own, and the parts that have none are muted ink.
 * Give it a `label` where no name is printed beside it.
 */
export function NessieBrandMark(props: { name: NessieMarkName; size?: NessieIconSize; tint?: string; label?: string }) {
  const palette = useNessiePalette()
  const side = points[props.size ?? 'md']
  const layers = useMemo(() => {
    const mark = (table as Record<NessieMarkName, Mark>)[props.name]
    const [x = 0, y = 0, width = 1, height = 1] = mark.box
    const fit = Math.min(side / width, side / height)
    const at = (point: Point): Point => ({
      x: (point.x - x - width / 2) * fit + side / 2,
      y: (point.y - y - height / 2) * fit + side / 2,
    })
    return mark.layers.map((layer) => {
      const outlines = place(flattenPath(layer.d) ?? [], at)
      return {
        ...layer,
        thickness: (layer.width ?? 0) * fit,
        outlines,
        spans: layer.fill ? fillSpans(outlines, side, ROW) : [],
      }
    })
  }, [props.name, side])
  const colour = (paint: string) => props.tint ?? (paint === 'ink' ? palette.inkMuted : paint)
  return (
    <View
      accessible={props.label !== undefined}
      accessibilityRole="image"
      accessibilityLabel={props.label}
      importantForAccessibility={props.label === undefined ? 'no-hide-descendants' : 'yes'}
      style={{ width: side, height: side }}
    >
      {layers.map((layer, index) => (
        <View key={index} style={{ position: 'absolute', width: side, height: side }}>
          {layer.fill
            ? layer.spans.map((span) => (
                <View
                  key={`${span.x} ${span.y}`}
                  style={{
                    position: 'absolute',
                    left: span.x,
                    top: span.y,
                    width: span.width,
                    height: ROW,
                    backgroundColor: colour(layer.fill ?? 'ink'),
                    opacity: layer.opacity ?? 1,
                  }}
                />
              ))
            : null}
          {layer.stroke
            ? layer.outlines.flatMap((outline, shape) => {
                const ends = outline.closed ? [...outline.points, outline.points[0]] : outline.points
                return ends.slice(1).map((to, piece) => (
                  <Stroke
                    key={`${shape} ${piece}`}
                    from={ends[piece] as Point}
                    to={to as Point}
                    width={layer.thickness}
                    color={colour(layer.stroke ?? 'ink')}
                    opacity={layer.opacity ?? 1}
                  />
                ))
              })
            : null}
        </View>
      ))}
    </View>
  )
}
