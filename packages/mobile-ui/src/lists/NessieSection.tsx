import { Children, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { FlatList, RefreshControl, ScrollView, View } from 'react-native'
import { NessieDivider, NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { useNessiePalette, useNessieScope, useNessieScreenSurface } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'

/** The heading of a group of rows: with a count, a trailing action, or collapsible. */
export function NessieSectionHeader(props: {
  title: string
  count?: number
  /** Give both to make the header open and close its section. */
  isExpanded?: boolean
  onToggle?: (expanded: boolean) => void
  trailing?: ReactNode
}) {
  const scope = useNessieScope()
  const collapsible = props.isExpanded !== undefined && props.onToggle !== undefined
  const heading = (
    <View style={{ minHeight: size.controlCompact, flexDirection: 'row', alignItems: 'center', gap: space.s6 }}>
      {collapsible ? (
        <NessieIcon name={props.isExpanded ? 'chevronDown' : 'chevronRight'} size="sm" color="inkSubtle" />
      ) : null}
      <NessieText variant="captionStrong" color="inkMuted" accessibilityRole="header">
        {scope === 'navigation' ? props.title.toUpperCase() : props.title}
      </NessieText>
      {props.count !== undefined ? (
        <NessieText variant="caption" color="inkSubtle" style={{ fontVariant: ['tabular-nums'] }}>
          {String(props.count)}
        </NessieText>
      ) : null}
    </View>
  )
  return (
    <View style={{ paddingHorizontal: space.s16, flexDirection: 'row', alignItems: 'center', gap: space.s8 }}>
      {collapsible ? (
        <NessiePressable
          feedback="fade"
          onPress={() => props.onToggle?.(!props.isExpanded)}
          accessibilityState={{ expanded: props.isExpanded }}
        >
          {heading}
        </NessiePressable>
      ) : (
        heading
      )}
      <View style={{ flex: 1 }} />
      {props.trailing}
    </View>
  )
}

/**
 * `grouped`: rows on a rounded card, for settings, forms and details. `plain`: rows edge to edge,
 * for a page that is one list.
 */
export type NessieSectionStyle = 'grouped' | 'plain'

function divided(children: ReactNode): ReactNode[] {
  return Children.toArray(children).flatMap((child, index) =>
    index === 0 ? [child] : [<NessieDivider key={`divider-${index}`} inset={space.s16} />, child],
  )
}

/**
 * A group of rows inside a scrolling page, with hairlines between them. For a whole-screen list
 * that needs lazy loading or pull to refresh use `NessieList`.
 */
export function NessieSection(props: {
  title?: string
  footer?: string
  style?: NessieSectionStyle
  children: ReactNode
}) {
  const palette = useNessiePalette()
  const screenSurface = useNessieScreenSurface()
  const grouped = (props.style ?? 'grouped') === 'grouped'
  return (
    <View style={{ gap: space.s4 }}>
      {props.title ? <NessieSectionHeader title={props.title} /> : null}
      <View
        style={{
          marginHorizontal: grouped ? space.s16 : 0,
          borderRadius: grouped ? radius.lg : 0,
          overflow: 'hidden',
          backgroundColor: grouped && screenSurface === 'plain' ? palette.surfaceRaised : palette.surface,
        }}
      >
        {divided(props.children)}
      </View>
      {props.footer ? (
        <NessieText
          variant="footnote"
          color="inkSubtle"
          style={{ paddingHorizontal: grouped ? space.s32 : space.s16, paddingTop: space.s2 }}
        >
          {props.footer}
        </NessieText>
      ) : null}
    </View>
  )
}

/** One section of a `NessieList`: a title, its rows with hairlines between them, and a footer. */
export function NessieListSection(props: { title?: string; footer?: string; children: ReactNode }) {
  return (
    <NessieSection title={props.title} footer={props.footer} style="plain">
      {props.children}
    </NessieSection>
  )
}

/**
 * A whole-screen list with pull to refresh. Give it `data` and `renderItem` for a long list, which
 * is then drawn lazily, with `header` for search and filters and `footer` for `NessieLoadMore`.
 * Give it children (`NessieListSection`s) for a short one.
 */
export function NessieList<Item>(props: {
  style?: NessieSectionStyle
  data?: readonly Item[]
  renderItem?: (item: Item, index: number) => ReactElement
  keyExtractor?: (item: Item, index: number) => string
  header?: ReactElement
  footer?: ReactElement
  /** What the list shows when `data` is empty. */
  empty?: ReactElement
  onRefresh?: () => Promise<void> | void
  children?: ReactNode
}) {
  const palette = useNessiePalette()
  const [refreshing, setRefreshing] = useState(false)
  const { onRefresh, renderItem } = props
  const background = props.style === 'grouped' ? palette.surfaceSunken : palette.surface
  const refreshControl = onRefresh ? (
    <RefreshControl
      refreshing={refreshing}
      tintColor={palette.inkSubtle}
      colors={[palette.accent]}
      progressBackgroundColor={palette.surface}
      onRefresh={() => {
        setRefreshing(true)
        void Promise.resolve(onRefresh()).finally(() => setRefreshing(false))
      }}
    />
  ) : undefined
  if (props.data && renderItem) {
    return (
      <FlatList
        data={props.data}
        renderItem={({ item, index }) => renderItem(item, index)}
        keyExtractor={props.keyExtractor}
        ItemSeparatorComponent={ListSeparator}
        ListHeaderComponent={props.header}
        ListFooterComponent={props.footer}
        ListEmptyComponent={props.empty}
        refreshControl={refreshControl}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={{ flex: 1, backgroundColor: background }}
      />
    )
  }
  return (
    <ScrollView
      refreshControl={refreshControl}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      style={{ flex: 1, backgroundColor: background }}
      contentContainerStyle={{ gap: space.s16 }}
    >
      {props.header}
      {props.children}
      {props.footer}
    </ScrollView>
  )
}

function ListSeparator() {
  return <NessieDivider inset={space.s16} />
}
