import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import {
  AccessibilityInfo, ActivityIndicator, Animated, FlatList, Image, Modal, PanResponder, Pressable,
  ScrollView, StyleSheet, Switch, Text, View, processColor, useColorScheme, useWindowDimensions, type LayoutChangeEvent,
} from 'react-native'
import Svg, { Polyline, SvgXml } from 'react-native-svg'
import {
  MenuRowContent, type ChannelControl, type ChannelPanel, type MenuAction, type MenuColumn, type MenuCommand,
  type MenuEntry,
} from '../catalogue.generated'
import { decodeSvgDataUri, safeRasterDataUri, safeRemoteAvatarUrl } from './chat-avatar-model'
import { hasMenuLeading, iconLanes, menuDepth } from './menu-lanes'
import { chatText } from './strings'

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
  sliders: 'tune', folderOpen: 'folder-open', folderPlus: 'create-new-folder', google: 'public',
  apple: 'phone-iphone', microsoft: 'apps', ellipsis: 'more-horiz', more: 'more-horiz',
  cloudUpload: 'cloud-upload', upload: 'file-upload', fileArchive: 'folder-zip', fileAudio: 'audiotrack',
  fileCode: 'code', fileImport: 'file-download', fileVideo: 'video-file', file: 'insert-drive-file',
  pencil: 'edit', pencilLine: 'edit', penTool: 'brush', copy: 'content-copy', link: 'link',
  share: 'share', circleInfo: 'info-outline', circleHelp: 'help-outline', arrowLeftRight: 'swap-horiz',
  arrowRightLeft: 'swap-horiz', arrowUpRight: 'open-in-new', userMinus: 'person-remove',
  unassigned: 'person-off', history: 'history', eye: 'visibility', shapes: 'category',
  sparkles: 'auto-awesome', shieldAlert: 'gpp-maybe', accessRules: 'description',
  agentStore: 'storefront', announcements: 'campaign', mailboxes: 'all-inbox', savedReplies: 'quickreply',
  mobilePush: 'smartphone', pricing: 'sell', telemetry: 'show-chart', tools: 'build', zap: 'bolt',
  rocket: 'rocket-launch', note: 'edit-note', paperclip: 'attach-file', bookmark: 'bookmark-border',
  filter: 'filter-list', gauge: 'speed', automations: 'account-tree', apps: 'apps', aiModels: 'memory',
  download: 'file-download',
  arrowDown: 'arrow-downward', arrowLeft: 'arrow-back', arrowRight: 'arrow-forward', arrowUp: 'arrow-upward',
  arrowDownAZ: 'sort-by-alpha', arrowDownWideNarrow: 'sort',
  chevronDown: 'expand-more', chevronLeft: 'chevron-left', chevronRight: 'chevron-right', chevronUp: 'expand-less',
  columns: 'vertical-split', columnsTwo: 'view-column', conversations: 'forum',
  debug: 'bug-report', expand: 'fullscreen', flaskConical: 'science',
  grip: 'drag-indicator', reorder: 'reorder', hand: 'pan-tool', health: 'monitor-heart',
  lifecycleStage: 'flag', listTree: 'account-tree', loader: 'autorenew', merge: 'merge',
  minus: 'remove', moon: 'dark-mode', pin: 'push-pin', pinOff: 'remove-circle-outline',
  button: 'smart-button', heading: 'title', image: 'image', newsletter: 'newspaper',
  spacer: 'height', textBlock: 'notes',
  play: 'play-arrow', packageCheck: 'inventory', pointer: 'near-me', redo: 'redo',
  reply: 'reply', ruler: 'straighten', squareCheck: 'check-box', thumbsUp: 'thumb-up',
  trendingUp: 'trending-up', x: 'close',
  annoyed: 'sentiment-dissatisfied', ban: 'block', bellOff: 'notifications-off', bold: 'format-bold',
  box: 'inventory-2', brain: 'psychology', camera: 'photo-camera', circleCheck: 'check-circle-outline',
  circleStop: 'stop-circle', circleX: 'cancel', cloud: 'cloud', frown: 'sentiment-very-dissatisfied',
  globe: 'language', italic: 'format-italic', key: 'vpn-key', laugh: 'sentiment-very-satisfied',
  lightbulb: 'lightbulb', listOrdered: 'format-list-numbered', meh: 'sentiment-neutral', mic: 'mic',
  micOff: 'mic-off', phoneOff: 'call-end', quote: 'format-quote', server: 'dns',
  shoppingBasket: 'shopping-basket', smilePlus: 'add-reaction', sprout: 'spa', squarePen: 'edit',
  target: 'gps-fixed', terminal: 'terminal', ticket: 'confirmation-number', triangleAlert: 'warning-amber',
  sun: 'wb-sunny', tablet: 'tablet', undo: 'undo',
  flag: 'outlined-flag', user: 'person-outline', handshake: 'handshake', heart: 'favorite-border',
  'circle-check': 'check-circle-outline', bolt: 'bolt', seedling: 'spa', trophy: 'emoji-events',
  briefcase: 'work-outline', 'box-archive': 'archive', tag: 'sell',
  'face-smile': 'sentiment-satisfied-alt', 'face-meh': 'sentiment-neutral',
  'face-grin-wink': 'sentiment-satisfied-alt', 'face-grin-beam': 'sentiment-very-satisfied',
  'face-frown': 'sentiment-dissatisfied', 'face-sad-tear': 'sentiment-very-dissatisfied',
  'face-meh-blank': 'sentiment-neutral', 'facebook-messenger': 'chat',
  facebook: 'chat', instagram: 'photo-camera', whatsapp: 'chat', icloud: 'cloud-queue',
  flagged: 'flag', send: 'send', sent: 'send',
  drafts: 'drafts', junk: 'report-gmailerrorred', spam: 'report-gmailerrorred', gmail: 'mail-outline',
  outlook: 'apps', imap: 'alternate-email', forward: 'forward', warning: 'warning-amber',
  alertTriangle: 'warning-amber', doneAll: 'done-all',
  allInbox: 'all-inbox', lockClosed: 'lock-outline',
}
const symbolFor = (name: string | undefined): Glyph | undefined =>
  name && Object.hasOwn(symbols, name) ? symbols[name] : undefined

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

const isMenuAction = (value: unknown): boolean =>
  hasStrings(value, ['id', 'label']) && typeof value.disabled === 'boolean'
  && optionalFields(value, 'string', ['icon']) && optionalFields(value, 'boolean', ['danger'])
  && (value.items == null || (Array.isArray(value.items) && value.items.every(isMenuAction)))

const isMenu = (model: unknown): boolean =>
  hasStrings(model, ['id', 'label']) && Array.isArray(model.entries) && model.entries.every(entry =>
    hasStrings(entry, ['id', 'kind', 'title']) && Number.isInteger(entry.depth)
    && optionalFields(entry, 'string', ['hint', 'count', 'countLabel', 'unread', 'unreadLabel',
      'badge', 'badgeLabel', 'icon', 'avatar', 'glyph', 'presence', 'reorderGroup'])
    && optionalFields(entry, 'boolean', ['expanded', 'selected', 'ancestor', 'emphasized', 'starred'])
    && Array.isArray(entry.commands) && entry.commands.every(command => hasStrings(command, ['id', 'role', 'label'])
      && typeof command.disabled === 'boolean'
      && optionalFields(command, 'string', ['icon']) && optionalFields(command, 'boolean', ['danger'])
      && (command.items == null || (Array.isArray(command.items) && command.items.every(isMenuAction))))
    && (entry.context == null || (Array.isArray(entry.context) && entry.context.every(isMenuAction)))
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
  const argb = processColor(value)
  if (typeof argb !== 'number') return 'transparent'
  const alpha = (argb >>> 24) * opacity / 255
  return `rgba(${argb >>> 16 & 255}, ${argb >>> 8 & 255}, ${argb & 255}, ${alpha})`
}

function isDarkColor(value: string): boolean {
  const argb = processColor(value)
  return typeof argb === 'number' && (argb >>> 16 & 255) * 0.299
    + (argb >>> 8 & 255) * 0.587 + (argb & 255) * 0.114 < 127.5
}

function useColors(palette: Palette) {
  const systemDark = useColorScheme() === 'dark'
  const surface = color(palette.list, color(palette.rail, systemDark ? '#1c1c1c' : '#ffffff'))
  const dark = isDarkColor(surface)
  const ink = color(palette.ink, dark ? '#f5f5f5' : '#1a1a1a')
  const muted = color(palette.muted, translucent(ink, 0.75))
  const accent = color(palette.accent, ink)
  const selection = color(palette.selection, translucent(accent, 0.16))
  const danger = color(palette.navDanger, dark ? '#ffb4ad' : '#a91d25')
  return {
    surface, ink, muted, accent, selection, danger,
    quiet: color(palette.quiet, translucent(ink, 0.64)),
    onAccent: color(palette.onAccent, isDarkColor(accent) ? '#ffffff' : '#1a1a1a'),
    ancestor: color(palette.ancestor, translucent(selection, 0.5)),
    divider: color(palette.navDivider, translucent(ink, 0.16)),
    controlSurface: color(palette.navControlSurface, translucent(ink, 0.07)),
    controlPressed: color(palette.navControlPressed, translucent(ink, 0.14)),
    overlaySurface: color(palette.panel, surface),
    warning: color(palette.navWarning, dark ? '#ffd28a' : '#8a4708'),
    dangerSoft: color(palette.dangerSoft, translucent(danger, 0.12)),
    link: color(palette.link, accent),
    focus: palette.focus === 'true',
  }
}

type Colors = ReturnType<typeof useColors>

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

const artwork = (value: string | undefined): { uri?: string; svgXml?: string } | undefined => {
  if (!value) return undefined
  const xml = decodeSvgDataUri(value)
  if (xml) return { svgXml: xml }
  const raster = safeRasterDataUri(value)
  if (raster) return { uri: raster }
  const remote = safeRemoteAvatarUrl(value)
  return remote ? { uri: remote } : undefined
}

function useArtwork(value: string | undefined) {
  const [failed, setFailed] = useState<string>()
  const resolved = value && value !== failed ? artwork(value) : undefined
  return {
    image: resolved?.uri ? { uri: resolved.uri } : undefined,
    svgXml: resolved?.svgXml,
    onError: resolved?.uri ? () => setFailed(value) : undefined,
  }
}

const hasLeading = (entry: MenuEntry) => hasMenuLeading(entry, name => Boolean(symbolFor(name)))

const presenceLabels: Readonly<Record<string, string>> = {
  online: 'Online',
  active: 'Online',
  away: 'Away',
  offline: 'Offline',
  unavailable: 'Local model offline',
  unknown: 'Local model availability unknown',
  'computer-offline': 'Computer offline',
  'computer-unknown': 'Computer availability unknown',
}

const presenceText = (language: string | undefined, state: string | undefined): string | undefined => {
  const key = state ? presenceLabels[state] : undefined
  return key ? chatText(language ? { language } : {}, key) : undefined
}

const isHeading = (entry: MenuEntry) => entry.kind === 'header' || entry.kind === 'heading'

function headingText(text: string, language: string | undefined): string {
  try { return text.toLocaleUpperCase(language || undefined) } catch { return text.toUpperCase() }
}

const hiddenFromAccessibility = { importantForAccessibility: 'no-hide-descendants' } as const
const GlyphMark = ({ name, ink, size = 20 }: { name: Glyph; ink: string; size?: number }) =>
  <MaterialIcons accessible={false} name={name} size={size} color={ink} />

type Choice = {
  id: string; label: string; selected?: boolean; disabled?: boolean; danger?: boolean; icon?: Glyph
  items?: readonly Choice[]
}

const mapMenuActionsToChoices = (items: readonly MenuAction[]): Choice[] =>
  items.map(item => ({
    id: item.id,
    label: item.label,
    danger: item.danger,
    disabled: item.disabled,
    icon: symbolFor(item.icon),
    items: item.items?.length ? mapMenuActionsToChoices(item.items) : undefined,
  }))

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
  const [stack, setStack] = useState<Array<{ label: string; choices: readonly Choice[] }>>([])
  const active = stack.length ? stack[stack.length - 1] : { label, choices }
  const first = active.choices.find(choice => choice.selected && !choice.disabled)
    ?? active.choices.find(choice => !choice.disabled)
  const menuWidth = Math.min(320, Math.max(0, width - 24))
  const left = Math.max(12, Math.min(anchor.x + anchor.width - menuWidth, width - menuWidth - 12))
  const below = height - anchor.y - anchor.height - 18
  const above = anchor.y - 18
  const count = active.choices.length + (stack.length ? 1 : 0)
  const openBelow = below >= Math.min(count * 48 + 8, 240) || below >= above
  const centered = Math.max(below, above) < 48
  const maxHeight = centered ? Math.max(0, height - 24) : openBelow ? below : above
  const placement = centered ? { top: 12 } : openBelow ? { top: anchor.y + anchor.height + 6 }
    : { bottom: height - anchor.y + 6 }
  return (
    <Modal transparent visible animationType="none" onRequestClose={close} onShow={() => focus(initial.current)}>
      <View style={styles.modal}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessible={false} importantForAccessibility="no" />
        <View accessibilityRole="menu" accessibilityLabel={active.label} accessibilityViewIsModal
          style={[styles.popup, placement, {
            backgroundColor: tint.overlaySurface, borderColor: tint.divider, left, maxHeight, width: menuWidth,
          }]}>
          <ScrollView keyboardShouldPersistTaps="handled">
            {stack.length > 0 && (
              <Pressable accessibilityRole="button" accessibilityLabel={stack.length > 1 ? stack[stack.length - 2].label : label}
                focusable onPress={() => setStack(prev => prev.slice(0, -1))}
                android_ripple={{ color: tint.controlPressed }} style={styles.option}>
                <GlyphMark name="chevron-left" ink={tint.quiet} size={18} />
                <Text style={[styles.wrap, styles.bold, { color: tint.ink }]}>{active.label}</Text>
              </Pressable>
            )}
            {active.choices.map(choice => (
              <Pressable key={choice.id} ref={choice === first ? initial : undefined}
                accessibilityRole="menuitem" accessibilityState={{ selected: choice.selected, disabled: choice.disabled }}
                accessibilityLabel={choice.label} focusable disabled={choice.disabled}
                onPress={() => {
                  if (choice.items?.length) setStack(prev => [...prev, { label: choice.label, choices: choice.items! }])
                  else select(choice.id)
                }}
                android_ripple={{ color: tint.controlPressed }}
                style={[styles.option, choice.selected && { backgroundColor: tint.selection },
                  choice.disabled && styles.disabled]}>
                {choice.icon ? (
                  <GlyphMark name={choice.icon} ink={choice.danger ? tint.danger : tint.quiet} size={18} />
                ) : null}
                <Text style={[styles.wrap, { color: choice.danger ? tint.danger : tint.ink }]}>{choice.label}</Text>
                {choice.selected ? <GlyphMark name="check" ink={tint.accent} />
                  : choice.items?.length ? <GlyphMark name="chevron-right" ink={tint.quiet} size={18} /> : null}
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

function MenuRowContentView({ entry, iconLane, tint, language }: {
  entry: MenuEntry; iconLane: boolean; tint: Colors; language: string | undefined
}) {
  const photo = useArtwork(entry.avatar)
  const unread = tint.focus ? undefined : entry.unread
  const emphasized = entry.selected || entry.ancestor || entry.emphasized || unread != null
  const heading = isHeading(entry)
  const icon = symbolFor(entry.icon)
  const fallbackGlyph = entry.title.trim().split(/\s+/u).slice(0, 2)
    .map(part => Array.from(part)[0]).join('')
  const strong = heading || emphasized
  const titleInk = entry.kind === 'error' ? tint.danger
    : heading || ['fold', 'note', 'status'].includes(entry.kind) ? tint.quiet : strong ? tint.ink : tint.muted
  const iconInk = heading && entry.icon === 'star' ? tint.warning : entry.selected ? tint.ink : tint.quiet
  return (
    <View {...hiddenFromAccessibility} style={styles.content}>
      {MenuRowContent.map(slot => <Fragment key={slot}>
        {slot === 'leading' && (iconLane || hasLeading(entry)) && (
          <View style={styles.leading}>
            {photo.svgXml ? (
              <View style={styles.avatar}>
                <SvgXml width={22} height={22} xml={photo.svgXml} />
              </View>
            ) : photo.image ? (
              <Image resizeMode="cover" source={photo.image} onError={photo.onError} style={styles.avatar} />
            ) : icon ? <GlyphMark name={icon} ink={iconInk} size={18} />
              : entry.glyph != null && (
                <Text style={[styles.avatarText, { color: tint.ink }]}>
                  {entry.glyph || headingText(fallbackGlyph, language)}
                </Text>
              )}
          </View>
        )}
        {slot === 'title' && (
          <View style={styles.wrap}>
            <Text numberOfLines={heading ? 1 : 2} style={[styles.title, strong && styles.bold,
              heading && styles.heading, entry.kind === 'heading' && styles.subheading,
              { color: titleInk }]}>{heading ? headingText(entry.title, language) : entry.title}</Text>
            {entry.hint ? <Text style={[styles.caption, { color: tint.quiet }]}>{entry.hint}</Text> : null}
            {entry.accessories?.map((accessory, index) => accessory.warning && !accessory.text
              ? <Text key={index} style={[styles.caption, { color: tint.warning }]}>{accessory.label}</Text> : null)}
          </View>
        )}
        {slot === 'count' && entry.count != null &&
          <Text style={[styles.count, { color: tint.quiet }]}>{entry.count}</Text>}
        {slot === 'unread' && unread != null &&
          <Text style={[styles.badge, { color: tint.onAccent, backgroundColor: tint.accent }]}>{unread}</Text>}
        {slot === 'badge' && entry.badge != null &&
          <Text style={[styles.badge, { color: tint.danger, backgroundColor: tint.dangerSoft }]}>{entry.badge}</Text>}
        {slot === 'trailing' && entry.accessories?.map((accessory, index) => {
          const ink = accessory.warning ? tint.warning : tint.quiet
          const mark = symbolFor(accessory.icon)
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
        {slot === 'trailing' && entry.kind === 'status' && <ActivityIndicator color={tint.accent} size="small" />}
        {slot === 'trailing' && entry.selected && <GlyphMark name="check" ink={tint.ink} size={16} />}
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
            accessibilityState={{ expanded: Boolean(anchor) }} style={styles.iconButton}
            android_ripple={{ color: tint.controlPressed }}>
            <GlyphMark name="reorder" ink={tint.quiet} size={18} />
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

function MenuCommandButton({ command, entry, revision, action, tint, leading = false }: {
  command: MenuCommand; entry: MenuEntry; revision: number; action: Action; tint: Colors; leading?: boolean
}) {
  const { anchor, anchorRef, open, close } = useChoices(revision)
  const menuChoices = useMemo(
    () => (command.items?.length ? mapMenuActionsToChoices(command.items) : []),
    [command.items],
  )
  const star = command.role === 'star'
  const ink = command.danger ? tint.danger : star && entry.starred ? tint.warning
    : entry.selected ? tint.ink : tint.quiet
  const glyph = (command.icon && !(command.role === 'menu' && command.icon === 'ellipsis') && symbolFor(command.icon))
    || commandMark(command.role, entry)
  const isNativeMenu = command.role === 'menu' && menuChoices.length > 0
  return (
    <>
      <Pressable ref={anchorRef} accessibilityRole={star ? 'togglebutton' : 'button'} accessibilityLabel={command.label}
        accessibilityState={{ disabled: command.disabled, checked: star ? entry.starred : undefined,
          expanded: isNativeMenu ? Boolean(anchor) : command.role === 'disclosure' ? entry.expanded : undefined }}
        disabled={command.disabled} focusable
        onPress={() => (isNativeMenu ? open() : action(command.id, undefined, revision))}
        android_ripple={{ color: tint.controlPressed }}
        style={[styles.iconButton, leading && styles.disclosureButton, command.disabled && styles.disabled]}>
        {entry.kind === 'note' || entry.kind === 'error'
          ? <Text style={{ color: tint.link }}>{command.label}</Text>
          : <GlyphMark name={glyph} ink={ink} size={18} />}
      </Pressable>
      {anchor && isNativeMenu && (
        <Choices anchor={anchor} choices={menuChoices} close={() => close()} label={command.label} tint={tint}
          select={id => { close(false); action(id, undefined, revision) }} />
      )}
    </>
  )
}

const filterInboxMenuEntries = (entries: readonly MenuEntry[]): MenuEntry[] => entries.filter(entry => {
  if (entry.kind === 'header' && entry.id === 'top') return false
  if (entry.id.startsWith('inbox:project:') || entry.id === 'inbox:direct' || entry.id === 'inbox:shared') {
    const unread = Number(entry.unread ?? 0)
    if (!Number.isFinite(unread) || unread <= 0) return false
  }
  return true
})

const hasInboxMarkRead = (entry: MenuEntry) => {
  if (!entry.id.startsWith('inbox:') && entry.id !== 'threads' && entry.id !== 'unread-messages') return undefined
  return entry.context?.find(item => !item.disabled && (item.id.endsWith('#read') || item.id.includes('mark-read')))
}

export { AndroidChannelsInboxMenu, useChannelsInboxData } from './mail/AndroidInboxMenuSection'

function MenuRow({
  entry, revision, action, tint, iconLane, language, first, register, move, finishDrag, setDragging,
}: {
  entry: MenuEntry; revision: number; action: Action; tint: Colors; iconLane: boolean
  language: string | undefined; first: boolean
  register: (id: string, node: View | null) => void; move: Move
  finishDrag: (source: MenuEntry, offset: number, revision: number) => void
  setDragging: (dragging: boolean) => void
}) {
  const primary = entry.commands.find(command => command.role === 'select')
    ?? entry.commands.find(command => command.role === 'disclosure' && entry.kind !== 'row')
  const disclosure = entry.kind === 'row' ? entry.commands.find(command => command.role === 'disclosure') : undefined
  const disclosureLeading = !!disclosure && !hasLeading(entry)
  const primaryDisclosureLeading = primary?.role === 'disclosure' && !hasLeading(entry)
  const heading = isHeading(entry)
  const unreadLabel = tint.focus ? undefined : entry.unreadLabel ?? entry.unread
  const presenceLabel = presenceText(language, entry.presence)
  const details = [
    entry.hint,
    presenceLabel,
    entry.countLabel ?? entry.count,
    unreadLabel,
    entry.badgeLabel ?? entry.badge,
    ...(entry.accessories?.map(accessory => accessory.label) ?? []),
  ].filter(Boolean).join(', ')
  const contents = <MenuRowContentView entry={entry} iconLane={iconLane && !disclosureLeading}
    tint={tint} language={language} />
  const chevron = primary?.role === 'disclosure'
    ? <GlyphMark name={commandMark(primary.role, entry)} ink={tint.quiet} size={16} /> : null
  const { anchor, anchorRef, open, close } = useChoices(revision)
  const contextChoices = useMemo(
    () => (entry.context?.length ? mapMenuActionsToChoices(entry.context) : []),
    [entry.context],
  )
  const setNode = useCallback((node: View | null) => {
    ;(anchorRef as MutableRefObject<View | null>).current = node
    register(entry.id, node)
  }, [anchorRef, entry.id, register])
  const commands = entry.commands.filter(command => command.id !== primary?.id && command.id !== disclosure?.id)
  const quickRead = hasInboxMarkRead(entry)
  const top = !first && heading ? entry.kind === 'header' ? 10 : 6 : 0
  const backgroundColor = entry.selected ? tint.selection : entry.ancestor ? tint.ancestor : undefined
  return (
    <View ref={setNode} collapsable={false} style={[styles.row,
      { paddingStart: 6 + menuDepth(entry) * 14 + (entry.kind === 'row' && !disclosureLeading ? 8 : 0),
        marginTop: top, backgroundColor }]}>
      {disclosureLeading && disclosure && <MenuCommandButton command={disclosure} entry={entry}
        action={action} revision={revision} tint={tint} leading />}
      {primary ? (
        <Pressable accessibilityRole={heading ? 'header' : 'button'} accessibilityLabel={primary.label}
          accessibilityValue={details ? { text: details } : undefined}
          accessibilityState={{ disabled: primary.disabled, expanded: entry.expanded, selected: entry.selected }}
          disabled={primary.disabled} focusable onPress={() => action(primary.id, undefined, revision)}
          onLongPress={contextChoices.length ? () => open() : undefined}
          android_ripple={{ color: tint.controlPressed }}
          style={[styles.primary, primary.disabled && styles.disabled]}>
          {primaryDisclosureLeading ? chevron : null}
          {contents}
          {primaryDisclosureLeading ? null : chevron}
        </Pressable>
      ) : (
        <View accessible accessibilityRole={heading ? 'header' : entry.kind === 'error' ? 'alert' : 'text'}
          accessibilityLabel={entry.title}
          accessibilityValue={details ? { text: details } : undefined} style={styles.primary}>
          {contents}
        </View>
      )}
      {anchor && contextChoices.length > 0 && (
        <Choices anchor={anchor} choices={contextChoices} close={() => close()} label={entry.title} tint={tint}
          select={id => { close(false); action(id, undefined, revision) }} />
      )}
      {commands.map(command => <MenuCommandButton key={command.id} command={command} entry={entry}
        action={action} revision={revision} tint={tint} />)}
      {quickRead ? (
        <Pressable accessibilityRole="button" accessibilityLabel={quickRead.label} focusable
          onPress={() => action(quickRead.id, undefined, revision)}
          android_ripple={{ color: tint.controlPressed }} style={styles.iconButton}>
          <GlyphMark name="done-all" ink={tint.quiet} size={17} />
        </Pressable>
      ) : null}
      {entry.reorder?.actions.length ? (
        <ReorderControl entry={entry} revision={revision} move={move} tint={tint}
          finishDrag={finishDrag} setDragging={setDragging} />
      ) : null}
      {disclosure && !disclosureLeading && <MenuCommandButton command={disclosure} entry={entry}
        action={action} revision={revision} tint={tint} />}
    </View>
  )
}

function measure(node: View): Promise<Rect> {
  return new Promise(done => node.measureInWindow((x, y, width, height) => done({ x, y, width, height })))
}

export function AndroidMenuColumn({ snapshot, palette, action }: Props) {
  const value = useMemo(() => decode<MenuColumn>(snapshot, isMenu), [snapshot])
  const onLayout = usePresentation(value?.revision, value?.model.id, action)
  const tint = useColors(palette)
  const entries = useMemo(() => filterInboxMenuEntries(value?.model.entries ?? []), [value])
  const lanes = useMemo(() => iconLanes(entries, name => Boolean(symbolFor(name))), [entries])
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
        scrollEnabled={dragRevision !== value.revision} keyboardShouldPersistTaps="handled" data={entries}
        keyExtractor={entry => entry.id} contentContainerStyle={{ paddingBottom: clearance }}
        renderItem={({ item, index }) => <MenuRow entry={item} revision={value.revision} action={action}
          iconLane={lanes.has(item.id)} language={palette.language} first={index === 0}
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
        android_ripple={{ color: tint.controlPressed }}
        style={[styles.picker, { backgroundColor: tint.controlSurface }]}>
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
  const { image, onError } = useArtwork(item.artwork)
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={item.detail ?? item.label}
      accessibilityState={{ disabled: item.disabled }} disabled={item.disabled} focusable onPress={select}
      android_ripple={{ color: tint.controlPressed }}
      style={[styles.tile, item.disabled && styles.disabled]}>
      <View {...hiddenFromAccessibility} style={styles.tileArtwork}>
        {image ? <Image resizeMode="contain" source={image} onError={onError} style={StyleSheet.absoluteFill} />
          : <GlyphMark name={item.symbol === 'image' ? 'image' : 'description'} ink={tint.quiet} size={28} />}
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
        const remove = item.role === 'remove'
        const selected = !toggle && item.selected === true
        const ink = remove || item.role === 'status' && model.id === 'error' ? tint.danger
          : item.role === 'status' ? tint.quiet : item.role === 'retry' ? tint.link : tint.ink
        const contents = (
          <View style={styles.wrap}>
            <Text numberOfLines={2} style={{ color: ink }}>{item.label}</Text>
            {item.detail ? <Text style={[styles.caption, { color: tint.muted }]}>{item.detail}</Text> : null}
          </View>
        )
        if (passive) return <View key={item.id} accessibilityLiveRegion={item.role === 'status' ? 'polite' : undefined}
          style={styles.panelRow}>{contents}</View>
        return (
          <Pressable key={item.id} focusable disabled={item.disabled} onPress={() => select(item)}
            accessibilityRole={toggle ? 'switch' : item.role === 'link' ? 'link' : 'button'}
            accessibilityLabel={item.label} accessibilityValue={item.detail ? { text: item.detail } : undefined}
            accessibilityState={{ disabled: item.disabled, selected: toggle ? undefined : item.selected,
              checked: toggle ? Boolean(item.selected) : undefined }}
            android_ripple={{ color: tint.controlPressed }}
            style={[styles.panelRow, selected && { backgroundColor: tint.selection },
              item.disabled && styles.disabled]}>
            {contents}
            {toggle ? (
              <View pointerEvents="none" {...hiddenFromAccessibility}>
                <Switch value={Boolean(item.selected)} disabled={item.disabled} focusable={false}
                  thumbColor={item.selected ? tint.onAccent : tint.muted}
                  trackColor={{ true: tint.accent, false: tint.divider }} />
              </View>
            ) : <GlyphMark name={actionGlyphs[item.role] ?? 'chevron-right'}
              ink={remove || item.role === 'retry' ? ink : tint.quiet} />}
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

export function AndroidChannelPanel({ snapshot, palette, action }: Props) {
  const value = useMemo(() => decode<ChannelPanel>(snapshot, isPanel), [snapshot])
  const onLayout = usePresentation(value?.revision, value?.model.id, action)
  const base = useColors(palette)
  if (!value) return null
  const { model, revision } = value
  const tint = { ...base, ink: color(model.ink, base.ink), muted: color(model.secondaryInk, base.muted),
    accent: color(model.accent, base.accent) }
  const first = model.controls[0]!
  const select = (item: ChannelControl) => { if (!item.disabled) action(item.id, undefined, revision) }
  const glyph = actionGlyphs[first.role]
  const actionInk = first.role === 'remove' ? color(model.ink, tint.danger) : tint.ink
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
          android_ripple={{ color: tint.controlPressed }}
          style={[styles.action, first.disabled && styles.disabled]}>
          {glyph ? <GlyphMark name={glyph} ink={actionInk} />
            : <Text numberOfLines={1} style={{ color: actionInk }}>{first.label}</Text>}
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { alignItems: 'center', borderRadius: 8, flexDirection: 'row', gap: 4,
    marginBottom: 2, marginHorizontal: 6, minHeight: 38, paddingEnd: 6 },
  primary: { alignItems: 'center', borderRadius: 8, flex: 1, flexDirection: 'row', gap: 4, minHeight: 38, minWidth: 0 },
  content: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 8, minWidth: 0 },
  wrap: { flex: 1, minWidth: 0 },
  title: { fontSize: 15 },
  heading: { fontSize: 12, fontWeight: '700', letterSpacing: 0.5 },
  subheading: { fontSize: 11, fontWeight: '700' },
  bold: { fontWeight: '600' },
  caption: { fontSize: 12 },
  count: { fontSize: 13, fontVariant: ['tabular-nums'] },
  badge: { borderRadius: 100, fontSize: 12, fontVariant: ['tabular-nums'], fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2 },
  leading: { alignItems: 'center', height: 22, justifyContent: 'center', width: 22 },
  avatar: { borderRadius: 6, height: 22, width: 22, overflow: 'hidden' },
  avatarText: { fontSize: 12, fontWeight: '700' },
  accessory: { alignItems: 'center', flexDirection: 'row', gap: 4, maxWidth: '30%' },
  disabled: { opacity: 0.6 },
  iconButton: { alignItems: 'center', borderRadius: 8, justifyContent: 'center',
    minHeight: 38, minWidth: 44, paddingHorizontal: 4 },
  disclosureButton: { minWidth: 27 },
  modal: { flex: 1 },
  popup: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, elevation: 12,
    overflow: 'hidden', paddingVertical: 4, position: 'absolute' },
  option: { alignItems: 'center', flexDirection: 'row', gap: 8, minHeight: 48, paddingHorizontal: 14, paddingVertical: 8 },
  panel: { borderRadius: 8 },
  picker: { alignItems: 'center', borderRadius: 100, flex: 1, flexDirection: 'row', gap: 8, paddingHorizontal: 12 },
  tile: { alignItems: 'center', flex: 1, gap: 4, padding: 4 },
  tileArtwork: { alignItems: 'center', alignSelf: 'stretch', flex: 1, justifyContent: 'center' },
  tileLabel: { textAlign: 'center' },
  metric: { gap: 4 },
  metricValue: { fontSize: 22, fontVariant: ['tabular-nums'], fontWeight: '700' },
  panelRows: { gap: 4, paddingHorizontal: 8 },
  panelRow: { alignItems: 'center', borderRadius: 8, flexDirection: 'row', gap: 8, minHeight: 38, paddingVertical: 4 },
  action: { alignItems: 'center', flex: 1, justifyContent: 'center' },
})
