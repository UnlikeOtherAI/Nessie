import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AccessibilityInfo, ActivityIndicator, Animated, FlatList, Image, Modal, PanResponder, Pressable,
  ScrollView, StyleSheet, Switch, Text, View, processColor, useWindowDimensions, type LayoutChangeEvent,
} from 'react-native'
import Svg, { Polyline } from 'react-native-svg'
import { MenuRowContent, type ChannelControl, type ChannelPanel, type MenuColumn, type MenuCommand, type MenuEntry } from '../catalogue.generated'

type Action = (id: string, value?: string, revision?: number) => void
type Palette = Record<string, string>
type Props = { snapshot: string; palette: Palette; action: Action }
type Snapshot<Model> = { revision: number; model: Model }
type Glyph = keyof typeof MaterialIcons.glyphMap
type Rect = { x: number; y: number; width: number; height: number }
type Move = (source: MenuEntry, target: string, revision: number) => void

const symbols: Readonly<Record<string, Glyph>> = {
  channel: 'tag', hash: 'tag', lock: 'lock-outline', computer: 'computer', code: 'code',
  plus: 'add', document: 'description', archive: 'archive', calendar: 'calendar-today',
  clock: 'schedule', mail: 'mail-outline', list: 'format-list-bulleted', bank: 'account-balance',
  chart: 'insert-chart-outlined', threads: 'forum', check: 'check', settings2: 'tune',
  folder: 'folder-open', users: 'people-outline', settings: 'settings', star: 'star-outline',
  messageSquare: 'chat-bubble-outline', search: 'search', fileText: 'description',
  activity: 'timeline', bell: 'notifications-none', inbox: 'inbox', circleAlert: 'error-outline',
  home: 'home', layers: 'layers', credits: 'credit-card', pieChart: 'pie-chart-outline',
  refresh: 'refresh', trash: 'delete-outline', team: 'group', contacts: 'contacts',
  dashboard: 'dashboard', rows: 'reorder', fileImage: 'image', spreadsheet: 'table-chart',
  fileSpreadsheet: 'table-chart', organisation: 'business', calendarClock: 'event',
  barChart: 'bar-chart', person: 'person-outline', notifications: 'notifications-none',
  appearance: 'palette', smile: 'sentiment-satisfied-alt', connections: 'link',
  security: 'security', shieldCheck: 'verified-user', book: 'menu-book', bot: 'bolt',
  checklist: 'checklist', database: 'storage', phone: 'phone', message: 'chat-bubble-outline',
  sliders: 'tune',
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))

const hasStrings = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  isObject(value) && keys.every(key => typeof value[key] === 'string')

const optionalFields = (value: Record<string, unknown>, type: 'string' | 'boolean', keys: readonly string[]): boolean =>
  keys.every(key => value[key] == null || typeof value[key] === type)

function decode<Model>(snapshot: string, validModel: (model: unknown) => boolean): Snapshot<Model> | null {
  try {
    const value: unknown = JSON.parse(snapshot)
    if (!isObject(value) || !Number.isSafeInteger(value.revision) || !validModel(value.model)) return null
    return { revision: value.revision as number, model: value.model as Model }
  } catch {
    return null
  }
}

const isMenu = (model: unknown): boolean =>
  hasStrings(model, ['id', 'label']) && Array.isArray(model.entries) && model.entries.every(entry =>
    hasStrings(entry, ['id', 'kind', 'title']) && Number.isInteger(entry.depth)
    && optionalFields(entry, 'string', ['hint', 'count', 'countLabel', 'unread', 'unreadLabel',
      'badge', 'badgeLabel', 'icon', 'avatar', 'glyph', 'reorderGroup'])
    && optionalFields(entry, 'boolean', ['expanded', 'selected', 'ancestor', 'emphasized', 'starred'])
    && Array.isArray(entry.commands) && entry.commands.every(command => hasStrings(command, ['id', 'role', 'label'])
      && typeof command.disabled === 'boolean')
    && (entry.accessories == null || (Array.isArray(entry.accessories)
      && entry.accessories.every(accessory => hasStrings(accessory, ['label'])
        && optionalFields(accessory, 'string', ['text', 'icon']) && optionalFields(accessory, 'boolean', ['warning', 'progress']))))
    && (entry.reorder == null || (hasStrings(entry.reorder, ['label', 'position'])
      && Array.isArray(entry.reorder.actions) && entry.reorder.actions.every(action => hasStrings(action, ['label', 'target'])))))

const layouts = ['rows', 'picker', 'action', 'tile', 'metric'] as const satisfies readonly ChannelPanel['layout'][]
const isPanel = (model: unknown): boolean =>
  hasStrings(model, ['id', 'label']) && layouts.some(layout => layout === model.layout)
  && Array.isArray(model.controls) && model.controls.length > 0
  && model.controls.every(control => hasStrings(control, ['id', 'role', 'label'])
    && optionalFields(control, 'string', ['detail', 'artwork', 'symbol', 'trendLabel'])
    && optionalFields(control, 'boolean', ['selected', 'disabled']))

const color = (value: string | undefined, fallback: string): string =>
  typeof value === 'string' && processColor(value) != null ? value : fallback

function translucent(value: string, opacity: number): string {
  const rgba = processColor(value)
  if (typeof rgba !== 'number') return `rgba(0, 0, 0, ${opacity})`
  return `rgba(${rgba >>> 16 & 255}, ${rgba >>> 8 & 255}, ${rgba & 255}, ${opacity})`
}

function colors(palette: Palette) {
  return {
    surface: color(palette.list, '#24283d'),
    ink: color(palette.ink, '#ffffff'),
    muted: color(palette.muted, '#abafbd'),
    accent: color(palette.accent, '#4285f4'),
    onAccent: color(palette.onAccent, '#ffffff'),
    warning: color(palette.warning, '#d68124'),
    danger: color(palette.danger, '#e15050'),
  }
}

type Colors = ReturnType<typeof colors>

function usePresentation(revision: number | undefined, id: string | undefined, action: Action) {
  const [laidOut, setLaidOut] = useState(false)
  const acknowledged = useRef<{ id: string; revision: number } | null>(null)
  useEffect(() => {
    if (!laidOut || revision === undefined || id === undefined
      || (acknowledged.current?.id === id && acknowledged.current.revision === revision)) return
    const frame = requestAnimationFrame(() => {
      acknowledged.current = { id, revision }
      action('presented', undefined, revision)
    })
    return () => cancelAnimationFrame(frame)
  }, [action, id, laidOut, revision])
  return (event: LayoutChangeEvent) => {
    const { height, width } = event.nativeEvent.layout
    setLaidOut(width > 0 && height > 0)
  }
}

const artwork = (value: string | undefined) =>
  typeof value === 'string' && value.startsWith('data:image/png;base64,') && value.length <= 1_500_000
    ? { uri: value } : undefined

const hiddenFromAccessibility = { importantForAccessibility: 'no-hide-descendants' } as const
const GlyphMark = ({ name, ink, size = 20 }: { name: Glyph; ink: string; size?: number }) =>
  <MaterialIcons accessible={false} name={name} size={size} color={ink} />

type Choice = { id: string; label: string; selected?: boolean; disabled?: boolean }

function focus(view: View | null) {
  if (!view) return
  view.focus()
  AccessibilityInfo.sendAccessibilityEvent(view, 'focus')
}

/** A separate native window keeps the choices above both the WebView and other native columns. */
function Choices({ anchor, choices, close, label, select, tint }: {
  anchor: Rect; choices: readonly Choice[]; close: () => void; label: string
  select: (id: string) => void; tint: Colors
}) {
  const { height, width } = useWindowDimensions()
  const initial = useRef<View>(null)
  const first = choices.find(choice => choice.selected && !choice.disabled) ?? choices.find(choice => !choice.disabled)
  const menuWidth = Math.min(320, Math.max(0, width - 24))
  const left = Math.max(12, Math.min(anchor.x + anchor.width - menuWidth, width - menuWidth - 12))
  const below = height - anchor.y - anchor.height - 18
  const above = anchor.y - 18
  const openBelow = below >= Math.min(choices.length * 48 + 8, 240) || below >= above
  const centered = Math.max(below, above) < 48
  const maxHeight = centered ? Math.max(0, height - 24) : openBelow ? below : above
  const placement = centered ? { top: 12 } : openBelow ? { top: anchor.y + anchor.height + 6 }
    : { bottom: height - anchor.y + 6 }
  return (
    <Modal transparent visible animationType="none" onRequestClose={close} onShow={() => focus(initial.current)}>
      <View style={styles.modal}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessible={false} importantForAccessibility="no" />
        <View accessibilityRole="menu" accessibilityLabel={label} accessibilityViewIsModal
          style={[styles.popup, placement, { backgroundColor: tint.surface, left, maxHeight, width: menuWidth }]}>
          <ScrollView keyboardShouldPersistTaps="handled">
            {choices.map(choice => (
              <Pressable key={choice.id} ref={choice === first ? initial : undefined}
                accessibilityRole="menuitem" accessibilityState={{ selected: choice.selected, disabled: choice.disabled }}
                accessibilityLabel={choice.label} focusable disabled={choice.disabled}
                onPress={() => select(choice.id)}
                android_ripple={{ color: translucent(tint.ink, 0.12) }}
                style={[styles.option, choice.disabled && styles.disabled]}>
                <Text style={[styles.wrap, { color: tint.ink }]}>{choice.label}</Text>
                {choice.selected ? <GlyphMark name="check" ink={tint.accent} /> : null}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

function useChoices(revision: number) {
  const anchorRef = useRef<View>(null)
  const [opened, setOpened] = useState<(Rect & { revision: number }) | null>(null)
  const anchor = opened?.revision === revision ? opened : null
  const open = () => anchorRef.current?.measureInWindow((x, y, width, height) => {
    if (width > 0 && height > 0) setOpened({ x, y, width, height, revision })
  })
  const close = (restore = true) => {
    setOpened(null)
    if (restore) requestAnimationFrame(() => focus(anchorRef.current))
  }
  return { anchorRef, anchor, open, close }
}

function MenuRowContentView({ entry, tint }: { entry: MenuEntry; tint: Colors }) {
  const photo = artwork(entry.avatar)
  const initial = entry.title.split(/\s+/u).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase()
  const emphasized = entry.selected || entry.ancestor || entry.emphasized || entry.unread
  const heading = entry.kind === 'header' || entry.kind === 'heading'
  const icon = entry.icon && symbols[entry.icon]
  const badgeBackground = translucent(tint.accent, 0.16)
  return (
    <View {...hiddenFromAccessibility} style={styles.content}>
      {MenuRowContent.map(slot => <Fragment key={slot}>
        {slot === 'leading' && (entry.glyph != null || photo
          ? <View style={[styles.avatar, { backgroundColor: tint.accent }]}>
            <Text style={[styles.avatarText, { color: tint.onAccent }]}>{entry.glyph || initial}</Text>
            {photo ? <Image resizeMode="cover" source={photo} style={StyleSheet.absoluteFill} /> : null}
          </View>
          : icon && <GlyphMark name={icon} ink={tint.ink} />)}
        {slot === 'title' && (
          <View style={styles.wrap}>
            <Text numberOfLines={2} style={[styles.title, (heading || emphasized) && styles.bold,
              heading && styles.heading, { color: tint.ink }]}>{entry.title}</Text>
            {entry.hint ? <Text style={[styles.caption, { color: tint.muted }]}>{entry.hint}</Text> : null}
            {entry.accessories?.map((accessory, index) => accessory.warning && !accessory.text
              ? <Text key={index} style={[styles.caption, { color: tint.muted }]}>{accessory.label}</Text> : null)}
          </View>
        )}
        {slot === 'count' && entry.count != null &&
          <Text style={[styles.count, { color: tint.muted }]}>{entry.count}</Text>}
        {slot === 'unread' && entry.unread != null &&
          <Text style={[styles.badge, { color: tint.ink, backgroundColor: badgeBackground }]}>{entry.unread}</Text>}
        {slot === 'badge' && entry.badge != null &&
          <Text style={[styles.badge, { color: tint.danger, backgroundColor: badgeBackground }]}>{entry.badge}</Text>}
        {slot === 'trailing' && entry.accessories?.map((accessory, index) => {
          const ink = accessory.warning ? tint.warning : tint.muted
          const mark = accessory.icon && symbols[accessory.icon]
          return (
            <View key={index} style={styles.accessory}>
              {mark && <GlyphMark name={mark} ink={ink} size={15} />}
              {accessory.text ? (
                <Text numberOfLines={2} style={[styles.caption, { color: ink }]}>{accessory.text}</Text>
              ) : null}
              {accessory.progress && <ActivityIndicator color={tint.accent} size="small" />}
            </View>
          )
        })}
        {slot === 'trailing' && entry.selected && <GlyphMark name="check" ink={tint.accent} size={16} />}
      </Fragment>)}
    </View>
  )
}

function commandMark(role: MenuCommand['role'], entry: MenuEntry): Glyph {
  if (role === 'disclosure') return entry.expanded ? 'expand-more' : 'chevron-right'
  if (role === 'star') return entry.starred ? 'star' : 'star-outline'
  if (role === 'menu') return 'more-horiz'
  return 'add-circle-outline'
}

function ReorderControl({ entry, revision, move, tint, finishDrag, setDragging }: {
  entry: MenuEntry; revision: number; move: Move; tint: Colors
  finishDrag: (source: MenuEntry, offset: number, revision: number) => void
  setDragging: (dragging: boolean) => void
}) {
  const { anchor, anchorRef, open, close } = useChoices(revision)
  const translateY = useRef(new Animated.Value(0)).current
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dx, dy }) => Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx),
    onPanResponderGrant: () => setDragging(true),
    onPanResponderMove: (_, { dy }) => translateY.setValue(dy),
    onPanResponderRelease: (_, { dy }) => {
      translateY.setValue(0)
      setDragging(false)
      finishDrag(entry, dy, revision)
    },
    onPanResponderTerminate: () => {
      translateY.setValue(0)
      setDragging(false)
    },
  }), [entry, finishDrag, revision, setDragging, translateY])
  const reorder = entry.reorder
  if (!reorder || !reorder.actions.length) return null
  return (
    <>
      <View {...pan.panHandlers}>
        <Animated.View style={{ transform: [{ translateY }] }}>
          <Pressable ref={anchorRef} onPress={open} focusable accessibilityRole="button"
            accessibilityLabel={reorder.label} accessibilityValue={{ text: reorder.position }}
            accessibilityState={{ expanded: Boolean(anchor) }} style={styles.iconButton}>
            <GlyphMark name="reorder" ink={tint.ink} />
          </Pressable>
        </Animated.View>
      </View>
      {anchor && (
        <Choices anchor={anchor} label={reorder.label} close={close} tint={tint}
          choices={reorder.actions.map(item => ({ id: item.target, label: item.label }))}
          select={target => { close(); move(entry, target, revision) }} />
      )}
    </>
  )
}

function MenuRow({ entry, revision, action, tint, register, move, finishDrag, setDragging }: {
  entry: MenuEntry; revision: number; action: Action; tint: Colors
  register: (id: string, node: View | null) => void; move: Move
  finishDrag: (source: MenuEntry, offset: number, revision: number) => void
  setDragging: (dragging: boolean) => void
}) {
  const primary = entry.commands.find(command => command.role === 'select')
    ?? entry.commands.find(command => command.role === 'disclosure' && entry.kind !== 'row')
  const heading = entry.kind === 'header' || entry.kind === 'heading'
  const details = [entry.hint, entry.countLabel ?? entry.count, entry.unreadLabel ?? entry.unread,
    entry.badgeLabel ?? entry.badge, ...(entry.accessories?.map(accessory => accessory.label) ?? [])].filter(Boolean).join(', ')
  const contents = <MenuRowContentView entry={entry} tint={tint} />
  const setNode = useCallback((node: View | null) => register(entry.id, node), [entry.id, register])
  return (
    <View ref={setNode} collapsable={false} style={[styles.row,
      { paddingStart: 12 + Math.min(12, Math.max(0, entry.depth)) * 14 + (entry.kind === 'row' ? 8 : 0) }]}>
      {primary ? (
        <Pressable accessibilityRole="button" accessibilityLabel={primary.label}
          accessibilityValue={details ? { text: details } : undefined}
          accessibilityState={{ disabled: primary.disabled, expanded: entry.expanded, selected: entry.selected }}
          disabled={primary.disabled} focusable onPress={() => action(primary.id, undefined, revision)}
          android_ripple={{ color: translucent(tint.ink, 0.1) }}
          style={[styles.primary, primary.disabled && styles.disabled]}>
          {contents}
          {primary.role === 'disclosure' && <GlyphMark name={commandMark(primary.role, entry)} ink={tint.muted} size={16} />}
        </Pressable>
      ) : (
        <View accessible accessibilityRole={heading ? 'header' : 'text'} accessibilityLabel={entry.title}
          accessibilityValue={details ? { text: details } : undefined} style={styles.primary}>
          {contents}
        </View>
      )}
      {entry.commands.filter(command => command.id !== primary?.id).map(command => (
        <Pressable key={command.id} accessibilityRole="button" accessibilityLabel={command.label}
          accessibilityState={{ disabled: command.disabled, expanded: command.role === 'disclosure' ? entry.expanded : undefined }}
          disabled={command.disabled} focusable onPress={() => action(command.id, undefined, revision)}
          android_ripple={{ color: translucent(tint.ink, 0.1) }}
          style={[styles.iconButton, command.disabled && styles.disabled]}>
          {entry.kind === 'note' || entry.kind === 'error'
            ? <Text style={{ color: tint.accent }}>{command.label}</Text>
            : <GlyphMark name={commandMark(command.role, entry)} ink={tint.ink} />}
        </Pressable>
      ))}
      {entry.reorder?.actions.length ? (
        <ReorderControl entry={entry} revision={revision} move={move} tint={tint}
          finishDrag={finishDrag} setDragging={setDragging} />
      ) : null}
    </View>
  )
}

function measure(node: View): Promise<Rect> {
  return new Promise(done => node.measureInWindow((x, y, width, height) => done({ x, y, width, height })))
}

export function AndroidMenuColumn({ snapshot, palette, action }: Props) {
  const value = useMemo(() => decode<MenuColumn>(snapshot, isMenu), [snapshot])
  const onLayout = usePresentation(value?.revision, value?.model.id, action)
  const tint = colors(palette)
  const entries = value?.model.entries
  const revision = value?.revision
  const clearance = Math.max(0, Number(palette.clearance) || 0)
  const nodes = useRef(new Map<string, View>())
  const pendingMove = useRef<{ id: string; position: string; revision: number } | null>(null)
  const current = useRef({ revision, entries, action })
  const [dragRevision, setDragRevision] = useState<number | null>(null)
  useLayoutEffect(() => { current.current = { revision, entries, action } }, [revision, entries, action])
  const setDragging = useCallback((dragging: boolean) => {
    setDragRevision(dragging ? current.current.revision ?? null : null)
  }, [])
  const register = useCallback((id: string, node: View | null) => {
    if (node) nodes.current.set(id, node)
    else nodes.current.delete(id)
  }, [])
  const move = useCallback<Move>((source, target, renderedRevision) => {
    if (current.current.revision !== renderedRevision || !source.reorder?.position
      || !source.reorderGroup || source.id === target) return
    pendingMove.current = { id: source.id, position: source.reorder.position, revision: renderedRevision }
    current.current.action(source.id, target, renderedRevision)
  }, [])
  useEffect(() => {
    const previous = pendingMove.current
    if (!previous || previous.revision === revision) return
    pendingMove.current = null
    const position = entries?.find(entry => entry.id === previous.id)?.reorder?.position
    if (position && position !== previous.position) AccessibilityInfo.announceForAccessibility(position)
  }, [entries, revision])
  const finishDrag = useCallback(async (source: MenuEntry, offset: number, renderedRevision: number) => {
    if (current.current.revision !== renderedRevision) return
    const original = nodes.current.get(source.id)
    if (!original || !source.reorderGroup) return
    const box = await measure(original)
    const targetY = box.y + box.height / 2 + offset
    const candidates = (current.current.entries ?? []).filter(entry =>
      entry.id !== source.id && entry.reorderGroup === source.reorderGroup)
    const hits = await Promise.all(candidates.map(async entry => {
      const node = nodes.current.get(entry.id)
      const rect = node && await measure(node)
      return rect && rect.height > 0 && targetY >= rect.y && targetY < rect.y + rect.height ? entry.id : null
    }))
    const target = hits.find(item => item !== null)
    if (target) move(source, target, renderedRevision)
  }, [move])
  if (!value) return null
  return (
    <View onLayout={onLayout} style={[styles.fill, { backgroundColor: tint.surface }]}
      testID={`nessie.interface.menu.${value.model.id}`}>
      <FlatList accessibilityRole="list" accessibilityLabel={value.model.label}
        scrollEnabled={dragRevision !== value.revision} keyboardShouldPersistTaps="handled" data={value.model.entries}
        keyExtractor={entry => entry.id} contentContainerStyle={{ paddingBottom: clearance }}
        renderItem={({ item }) => <MenuRow entry={item} revision={value.revision} action={action}
          tint={tint} register={register} move={move} finishDrag={finishDrag} setDragging={setDragging} />} />
    </View>
  )
}

const actionGlyphs: Partial<Record<ChannelControl['role'], Glyph>> = {
  add: 'add', remove: 'remove-circle-outline', clone: 'content-copy',
  inspect: 'info-outline', send: 'send', retry: 'refresh',
}

function PanelPicker({ model, revision, tint, select }: {
  model: ChannelPanel; revision: number; tint: Colors; select: (item: ChannelControl) => void
}) {
  const { anchor, anchorRef, open, close } = useChoices(revision)
  const selected = model.controls.find(item => item.selected)
  return (
    <>
      <Pressable ref={anchorRef} focusable onPress={open} accessibilityRole="combobox" accessibilityLabel={model.label}
        accessibilityValue={selected ? { text: selected.label } : undefined}
        accessibilityState={{ expanded: Boolean(anchor) }}
        style={[styles.picker, { backgroundColor: translucent(tint.ink, 0.06) }]}>
        <Text numberOfLines={2} style={[styles.bold, styles.wrap, { color: tint.ink }]}>
          {selected?.label ?? model.label}
        </Text>
        <GlyphMark name="unfold-more" ink={tint.ink} size={16} />
      </Pressable>
      {anchor && <Choices anchor={anchor} choices={model.controls} close={close} label={model.label} tint={tint}
        select={id => {
          const item = model.controls.find(item => item.id === id)
          close()
          if (item) select(item)
        }} />}
    </>
  )
}

function PanelTile({ item, tint, select }: { item: ChannelControl; tint: Colors; select: () => void }) {
  const image = artwork(item.artwork)
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={item.detail ?? item.label}
      accessibilityState={{ disabled: item.disabled }} disabled={item.disabled} focusable onPress={select}
      style={[styles.tile, item.disabled && styles.disabled]}>
      <View {...hiddenFromAccessibility} style={styles.tileArtwork}>
        {image ? <Image resizeMode="contain" source={image} style={StyleSheet.absoluteFill} />
          : <GlyphMark name={item.symbol === 'image' ? 'image' : 'description'} ink={tint.ink} size={28} />}
      </View>
      <Text numberOfLines={2} style={[styles.caption, styles.tileLabel, { color: tint.ink }]}>{item.label}</Text>
    </Pressable>
  )
}

function PanelMetric({ item, tint }: { item: ChannelControl; tint: Colors }) {
  const trend = Array.isArray(item.trend) && item.trend.length > 1 && item.trend.length <= 1000
    && item.trend.every(Number.isFinite) ? item.trend : null
  const min = trend ? Math.min(...trend) : 0
  const max = trend ? Math.max(...trend) : 0
  const points = trend?.map((value, index) =>
    `${index * 100 / (trend.length - 1)},${max === min ? 18 : 2 + 32 * (1 - (value - min) / (max - min))}`).join(' ')
  return (
    <View style={styles.metric}>
      <Text style={[styles.metricValue, { color: tint.ink }]}>{item.label}</Text>
      {item.detail ? <Text numberOfLines={3} style={{ color: tint.muted }}>{item.detail}</Text> : null}
      {points && (
        <View accessible={Boolean(item.trendLabel)} accessibilityRole="image" accessibilityLabel={item.trendLabel}>
          <Svg width="100%" height={36} viewBox="0 0 100 36" preserveAspectRatio="none"
            importantForAccessibility="no-hide-descendants">
            <Polyline points={points} fill="none" stroke={tint.accent} strokeWidth={2} vectorEffect="non-scaling-stroke" />
          </Svg>
        </View>
      )}
    </View>
  )
}

function PanelRows({ model, tint, select }: {
  model: ChannelPanel; tint: Colors; select: (item: ChannelControl) => void
}) {
  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.fill} contentContainerStyle={styles.panelRows}>
      {model.controls.map(item => {
        const passive = item.role === 'status' || item.role === 'metric'
        const toggle = item.role === 'toggle'
        const contents = (
          <View style={styles.wrap}>
            <Text numberOfLines={2} style={{ color: tint.ink }}>{item.label}</Text>
            {item.detail ? <Text style={[styles.caption, { color: tint.muted }]}>{item.detail}</Text> : null}
          </View>
        )
        if (passive) return <View key={item.id} style={styles.panelRow}>{contents}</View>
        return (
          <Pressable key={item.id} focusable disabled={item.disabled} onPress={() => select(item)}
            accessibilityRole={toggle ? 'switch' : item.role === 'link' ? 'link' : 'button'}
            accessibilityLabel={item.label} accessibilityValue={item.detail ? { text: item.detail } : undefined}
            accessibilityState={{ disabled: item.disabled, checked: toggle ? Boolean(item.selected) : undefined }}
            android_ripple={{ color: translucent(tint.ink, 0.1) }}
            style={[styles.panelRow, item.disabled && styles.disabled]}>
            {contents}
            {toggle ? (
              <View pointerEvents="none" {...hiddenFromAccessibility}>
                <Switch value={Boolean(item.selected)} disabled={item.disabled} focusable={false}
                  trackColor={{ true: tint.accent }} />
              </View>
            ) : <GlyphMark name={item.role === 'remove' ? 'remove-circle-outline' : 'chevron-right'} ink={tint.muted} />}
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

export function AndroidChannelPanel({ snapshot, palette, action }: Props) {
  const value = useMemo(() => decode<ChannelPanel>(snapshot, isPanel), [snapshot])
  const onLayout = usePresentation(value?.revision, value?.model.id, action)
  if (!value) return null
  const { model, revision } = value
  const base = colors(palette)
  const tint = { ...base, ink: color(model.ink, base.ink), muted: color(model.secondaryInk, base.muted),
    accent: color(model.accent, base.accent) }
  const first = model.controls[0]!
  const select = (item: ChannelControl) => { if (!item.disabled) action(item.id, undefined, revision) }
  const glyph = actionGlyphs[first.role]
  return (
    <View onLayout={onLayout} testID={`nessie.interface.channels.${model.id}`}
      style={[styles.fill, styles.panel, { backgroundColor: color(model.fill, 'transparent') }]}>
      {model.layout === 'picker' && <PanelPicker model={model} revision={revision} select={select} tint={tint} />}
      {model.layout === 'tile' && <PanelTile item={first} select={() => select(first)} tint={tint} />}
      {model.layout === 'metric' && <PanelMetric item={first} tint={tint} />}
      {model.layout === 'rows' && <PanelRows model={model} select={select} tint={tint} />}
      {model.layout === 'action' && (
        <Pressable accessibilityRole="button" accessibilityLabel={first.label} accessibilityState={{ disabled: first.disabled }}
          focusable disabled={first.disabled} onPress={() => select(first)}
          android_ripple={{ color: translucent(tint.ink, 0.1) }}
          style={[styles.action, first.disabled && styles.disabled]}>
          {glyph ? <GlyphMark name={glyph} ink={tint.ink} />
            : <Text numberOfLines={1} style={{ color: tint.ink }}>{first.label}</Text>}
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 4, marginBottom: 2, minHeight: 38, paddingEnd: 12 },
  primary: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 4, minHeight: 38, minWidth: 0 },
  content: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 8, minWidth: 0 },
  wrap: { flex: 1, minWidth: 0 },
  title: { fontSize: 15 },
  heading: { fontSize: 13 },
  bold: { fontWeight: '600' },
  caption: { fontSize: 12 },
  count: { fontSize: 13, fontVariant: ['tabular-nums'] },
  badge: { borderRadius: 100, fontSize: 12, fontVariant: ['tabular-nums'], fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2 },
  avatar: { alignItems: 'center', borderRadius: 7, height: 26, justifyContent: 'center', overflow: 'hidden', width: 26 },
  avatarText: { fontSize: 12, fontWeight: '700' },
  accessory: { alignItems: 'center', flexDirection: 'row', gap: 4, maxWidth: '30%' },
  disabled: { opacity: 0.48 },
  iconButton: { alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 44, paddingHorizontal: 4 },
  modal: { flex: 1 },
  popup: { borderRadius: 12, elevation: 12, paddingVertical: 4, position: 'absolute' },
  option: { alignItems: 'center', flexDirection: 'row', gap: 8, minHeight: 48, paddingHorizontal: 14, paddingVertical: 8 },
  panel: { borderRadius: 8 },
  picker: { alignItems: 'center', borderRadius: 100, flex: 1, flexDirection: 'row', gap: 8, paddingHorizontal: 12 },
  tile: { alignItems: 'center', flex: 1, gap: 4, padding: 4 },
  tileArtwork: { alignItems: 'center', alignSelf: 'stretch', flex: 1, justifyContent: 'center' },
  tileLabel: { textAlign: 'center' },
  metric: { gap: 4 },
  metricValue: { fontSize: 22, fontVariant: ['tabular-nums'], fontWeight: '700' },
  panelRows: { gap: 4, paddingHorizontal: 8 },
  panelRow: { alignItems: 'center', flexDirection: 'row', gap: 8, minHeight: 38, paddingVertical: 4 },
  action: { alignItems: 'center', flex: 1, justifyContent: 'center' },
})
