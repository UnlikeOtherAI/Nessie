import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { PanResponder, View } from 'react-native'
import { NessieMoreButton } from '../actions/NessieMenu'
import { NessieCardFills } from '../containers/NessieCard'
import type { NessieMenuItem } from '../actions/NessieMenu'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessieText } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { size, space } from '../theme/tokens.generated'
import { arrangeDropped, arrangeOrder, arrangeResized, arrangeStepped } from './arrange'
import type { NessieArrangeItem } from './arrange'

/**
 * The arrangement for one width of the grid. `oneColumn` draws every tile across the whole width, where
 * only order and height can be changed.
 */
export type NessieArrangeLayout = {
  minWidth: number
  columns: number
  items: NessieArrangeItem[]
  oneColumn?: boolean
}

/** The host's words for the controls of an arrange grid. */
export type NessieArrangeLabels = Record<
  'move' | 'resize' | 'moveUp' | 'moveDown' | 'moveLeft' | 'moveRight' | 'wider' | 'narrower' | 'taller' | 'shorter',
  string
>

type Move = { title: string; icon: IconName; next: NessieArrangeItem[] }

/**
 * Tiles on a grid of columns that a person moves and resizes, by dragging or from each tile's menu.
 * While it is not being edited each tile is as tall as what it holds. Drawn with views alone, tiles are
 * laid row by row. `onChange` hands back the chosen layout's place in the list and its new items.
 */
export function NessieArrangeGrid(props: {
  layouts: NessieArrangeLayout[]
  isEditing: boolean
  labels: NessieArrangeLabels
  actions?: (id: string) => NessieMenuItem[]
  onChange: (layout: number, items: NessieArrangeItem[]) => void
  children: (id: string) => ReactNode
}) {
  const [width, setWidth] = useState(0)
  const fitting = props.layouts.filter((layout) => layout.minWidth <= width)
  const layout = fitting.sort((one, two) => two.minWidth - one.minWidth)[0] ?? props.layouts[0]
  if (!layout) return null
  const index = props.layouts.indexOf(layout)
  const cell = (width - space.s12 * (layout.columns - 1)) / layout.columns
  return (
    <NessieCardFills.Provider value>
      <View
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: space.s12 }}
      >
        {arrangeOrder(layout.items).map((item) => (
          <Tile
            key={item.id}
            item={item}
            layout={layout}
            width={layout.oneColumn ? width : cell * item.width + space.s12 * (item.width - 1)}
            cell={cell + space.s12}
            isEditing={props.isEditing}
            labels={props.labels}
            actions={props.actions?.(item.id) ?? []}
            onChange={(items) => props.onChange(index, items)}
          >
            {props.children(item.id)}
          </Tile>
        ))}
      </View>
    </NessieCardFills.Provider>
  )
}

function Tile(props: {
  item: NessieArrangeItem
  layout: NessieArrangeLayout
  width: number
  cell: number
  isEditing: boolean
  labels: NessieArrangeLabels
  actions: NessieMenuItem[]
  onChange: (items: NessieArrangeItem[]) => void
  children: ReactNode
}) {
  const { item, layout, labels, onChange, cell } = props
  const { items, columns, oneColumn } = layout
  const palette = useNessiePalette()
  const [offset, setOffset] = useState<{ x: number; y: number } | null>(null)
  const unit = size.gridRow + space.s12
  const resized = (across: number, down: number) =>
    arrangeResized(items, item.id, item.width + across, item.height + down, columns)
  const moves: Move[] = [
    { title: labels.moveUp, icon: 'arrowUp', next: arrangeStepped(items, item.id, 'up', columns) },
    { title: labels.moveDown, icon: 'arrowDown', next: arrangeStepped(items, item.id, 'down', columns) },
    ...(oneColumn ? [] : [
      { title: labels.moveLeft, icon: 'arrowLeft' as const, next: arrangeStepped(items, item.id, 'left', columns) },
      { title: labels.moveRight, icon: 'arrowRight' as const, next: arrangeStepped(items, item.id, 'right', columns) },
      { title: labels.wider, icon: 'plus' as const, next: resized(1, 0) },
      { title: labels.narrower, icon: 'minus' as const, next: resized(-1, 0) },
    ]),
    { title: labels.taller, icon: 'plus', next: resized(0, 1) },
    { title: labels.shorter, icon: 'minus', next: resized(0, -1) },
  ]
  const responders = useMemo(() => [false, true].map((resizing) => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_, gesture) => {
      if (!resizing) setOffset({ x: gesture.dx, y: gesture.dy })
    },
    onPanResponderRelease: (_, gesture) => {
      setOffset(null)
      const across = oneColumn ? 0 : Math.round(gesture.dx / cell)
      const down = Math.round(gesture.dy / unit)
      const next = resizing
        ? arrangeResized(items, item.id, item.width + across, item.height + down, columns)
        : arrangeDropped(items, item.id, item.column + across, item.row + down, columns)
      if (JSON.stringify(next) !== JSON.stringify(items)) onChange(next)
    },
  })), [items, item, columns, oneColumn, cell, unit, onChange])
  if (!props.isEditing) return <View style={{ width: props.width }}>{props.children}</View>
  const actions = {
    accessibilityActions: moves.map((move) => ({ name: move.title, label: move.title })),
    onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => {
      const move = moves.find((each) => each.title === event.nativeEvent.actionName)
      if (move) onChange(move.next)
    },
  }
  const handle = { width: size.touchTarget, height: size.touchTarget, alignItems: 'center', justifyContent: 'center' }
  return (
    <View
      style={{
        width: props.width, height: item.height * unit - space.s12, overflow: 'hidden',
        backgroundColor: palette.surface, zIndex: offset ? 1 : 0,
        transform: offset ? [{ translateX: offset.x }, { translateY: offset.y }] : [],
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s4 }}>
        <View
          accessible
          accessibilityLabel={`${labels.move}, ${item.title}`}
          {...actions}
          {...responders[0]?.panHandlers}
          style={handle as never}
        >
          <NessieIcon name="grip" color="inkMuted" />
        </View>
        <NessieText variant="captionStrong" color="inkMuted" numberOfLines={1} style={{ flex: 1 }}>
          {item.title}
        </NessieText>
        <NessieMoreButton
          sections={[
            moves.map((move) => ({
              title: move.title,
              icon: move.icon,
              disabled: JSON.stringify(move.next) === JSON.stringify(items),
              onPress: () => onChange(move.next),
            })),
            props.actions,
          ]}
        />
      </View>
      <View style={{ flex: 1, overflow: 'hidden' }}>{props.children}</View>
      <View
        accessible
        accessibilityLabel={`${labels.resize}, ${item.title}`}
        {...actions}
        {...responders[1]?.panHandlers}
        style={[handle as never, { position: 'absolute', right: 0, bottom: 0 }]}
      >
        <NessieIcon name="expand" size="sm" color="inkMuted" />
      </View>
    </View>
  )
}
