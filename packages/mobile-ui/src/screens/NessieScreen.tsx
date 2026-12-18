import { useState } from 'react'
import type { ReactNode } from 'react'
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { NessieToastHost } from '../states/NessieStates'
import type { NessieToast } from '../states/NessieStates'
import { NessieDivider, NessieText } from '../theme/primitives'
import { NessieScreenSurfaceProvider, useNessiePalette } from '../theme/theme'
import { size, space } from '../theme/tokens.generated'

/** `readable`: text and forms keep a readable measure, centred on a wide screen. `full`: lists, tables and media. */
export type NessieScreenWidth = 'readable' | 'full'
/**
 * `plain`: the page colour, for lists, conversations, reading. `grouped`: the recessed colour
 * sections and cards stand out from.
 */
export type NessieScreenSurface = 'plain' | 'grouped'

/**
 * The body of every screen: its background, its scrolling, its width and pull to refresh, with the
 * bars, the floating button and the toast in their places around it.
 * Pass `scrolls={false}` for a screen whose content scrolls itself: a `NessieList`, a transcript.
 */
export function NessieScreen(props: {
  surface?: NessieScreenSurface
  width?: NessieScreenWidth
  scrolls?: boolean
  gap?: number
  onRefresh?: () => Promise<void> | void
  /** A `NessieTopBar`. */
  topBar?: ReactNode
  /** A `NessieBottomBar` or a `NessieTabBar`. */
  bottomBar?: ReactNode
  /** A `NessieFAB`, placed bottom trailing above the bottom bar. */
  floating?: ReactNode
  toast?: NessieToast | null
  onDismissToast?: () => void
  children: ReactNode
}) {
  const { surface = 'plain', width = 'readable', scrolls = true, onRefresh } = props
  const palette = useNessiePalette()
  const [refreshing, setRefreshing] = useState(false)
  const maxWidth = width === 'readable' ? size.readableWidth : undefined
  const background = surface === 'grouped' ? palette.surfaceSunken : palette.surface
  return (
    <NessieScreenSurfaceProvider surface={surface}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, backgroundColor: background }}
      >
        {props.topBar}
        <View style={{ flex: 1 }}>
          {scrolls ? (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              refreshControl={
                onRefresh ? (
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
              }
              contentContainerStyle={{ paddingVertical: space.s16, alignItems: 'center' }}
            >
              <View style={{ width: '100%', maxWidth, gap: props.gap ?? space.s16 }}>{props.children}</View>
            </ScrollView>
          ) : (
            <View style={{ flex: 1, width: '100%', maxWidth, alignSelf: 'center' }}>{props.children}</View>
          )}
          {props.floating ? (
            <View pointerEvents="box-none" style={{ position: 'absolute', right: space.s16, bottom: space.s16 }}>
              {props.floating}
            </View>
          ) : null}
          <NessieToastHost toast={props.toast ?? null} onDismiss={props.onDismissToast ?? noop} />
        </View>
        {props.bottomBar}
      </KeyboardAvoidingView>
    </NessieScreenSurfaceProvider>
  )
}

function noop() {}

/**
 * The actions that finish a screen, pinned above the bottom edge, clear of the keyboard and the
 * system navigation: the step of a flow, the reply of a ticket, the composer of a conversation.
 * A screen that saves by itself has none.
 */
export function NessieBottomBar(props: { children: ReactNode }) {
  const palette = useNessiePalette()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ backgroundColor: palette.surface, paddingBottom: insets.bottom }}>
      <NessieDivider />
      <View
        style={{
          width: '100%',
          maxWidth: size.readableWidth,
          alignSelf: 'center',
          paddingHorizontal: space.s16,
          paddingVertical: space.s8,
        }}
      >
        {props.children}
      </View>
    </View>
  )
}

/** Insets a block of a screen to the page margin. Sections and cards do this themselves. */
export function NessiePageMargin(props: { children: ReactNode }) {
  return <View style={{ paddingHorizontal: space.s16 }}>{props.children}</View>
}

/** The heading of a page inside its scroll: what this screen is, in a line, and one sentence if it needs it. */
export function NessiePageHeader(props: { title: string; subtitle?: string; eyebrow?: string; trailing?: ReactNode }) {
  return (
    <View style={{ paddingHorizontal: space.s16, flexDirection: 'row', alignItems: 'flex-start', gap: space.s12 }}>
      <View style={{ flex: 1, gap: space.s4 }}>
        {props.eyebrow ? (
          <NessieText variant="captionStrong" color="inkSubtle">
            {props.eyebrow}
          </NessieText>
        ) : null}
        <NessieText variant="display" accessibilityRole="header">
          {props.title}
        </NessieText>
        {props.subtitle ? (
          <NessieText variant="label" color="inkMuted">
            {props.subtitle}
          </NessieText>
        ) : null}
      </View>
      {props.trailing}
    </View>
  )
}
