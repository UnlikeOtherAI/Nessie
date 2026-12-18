import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AccessibilityInfo, ActivityIndicator, Animated, View } from 'react-native'
import { NessieButton, NessieIconButton, NessieLink } from '../actions/NessieButton'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessiePressable, NessieText, elevationStyle } from '../theme/primitives'
import { formatPage, useNessiePalette, useNessieStrings } from '../theme/theme'
import { motion, opacity, radius, size, space } from '../theme/tokens.generated'

/** Whether the reader asked the system for less motion. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false)
  useEffect(() => {
    let live = true
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (live) setReduce(value)
    })
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce)
    return () => {
      live = false
      subscription.remove()
    }
  }, [])
  return reduce
}

/** What a list or a page shows when it has nothing yet: what would be here, and the way to add the first one. */
export function NessieEmptyState(props: { title: string; message?: string; icon?: IconName; children?: ReactNode }) {
  return (
    <View style={{ padding: space.s24, alignItems: 'center', gap: space.s8 }}>
      {props.icon ? <NessieIcon name={props.icon} size="hero" color="inkSubtle" /> : null}
      <NessieText variant="heading" align="center">
        {props.title}
      </NessieText>
      {props.message ? (
        <NessieText variant="label" color="inkMuted" align="center">
          {props.message}
        </NessieText>
      ) : null}
      {props.children ? <View style={{ paddingTop: space.s8 }}>{props.children}</View> : null}
    </View>
  )
}

/** `page`: fills the page or the list it stands in for. `inline`: one row among others. */
export type NessieStateLayout = 'page' | 'inline'

/**
 * A read that failed, in a sentence, with the way to try again. The sentence is the server's or a
 * translated one; it never shows a code.
 */
export function NessieErrorState(props: {
  message: string
  title?: string
  layout?: NessieStateLayout
  onRetry?: () => void
}) {
  const strings = useNessieStrings()
  if (props.layout === 'inline') {
    return (
      <View
        accessibilityRole="alert"
        style={{
          minHeight: size.rowMinHeight,
          paddingHorizontal: space.s16,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.s8,
        }}
      >
        <NessieIcon name="error" size="sm" color="danger" />
        <NessieText variant="label" color="dangerText" style={{ flex: 1 }}>
          {props.message}
        </NessieText>
        {props.onRetry ? <NessieLink title={strings.retry} onPress={props.onRetry} /> : null}
      </View>
    )
  }
  return (
    <View accessibilityRole="alert" style={{ padding: space.s24, alignItems: 'center', gap: space.s8 }}>
      <NessieIcon name="error" size="hero" color="danger" />
      {props.title ? (
        <NessieText variant="heading" align="center">
          {props.title}
        </NessieText>
      ) : null}
      <NessieText variant="label" color="inkMuted" align="center">
        {props.message}
      </NessieText>
      {props.onRetry ? (
        <View style={{ paddingTop: space.s8 }}>
          <NessieButton title={strings.retry} icon="refresh" onPress={props.onRetry} />
        </View>
      ) : null}
    </View>
  )
}

/** Work of unknown length. A given label is shown beside it; with none it says “Loading” to assistive technology. */
export function NessieSpinner(props: { label?: string }) {
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label ?? strings.loading}
      style={{
        minHeight: size.rowMinHeight,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.s8,
      }}
    >
      <ActivityIndicator size="small" color={palette.inkSubtle} />
      {props.label ? (
        <NessieText variant="label" color="inkMuted">
          {props.label}
        </NessieText>
      ) : null}
    </View>
  )
}

/**
 * `list`: rows with a leading mark and two lines. `detail`: a heading and lines of facts. `cards`:
 * blocks the size of cards.
 */
export type NessieSkeletonVariant = 'list' | 'detail' | 'cards'

/** The shape of what is loading, so a screen arrives once and nothing moves when the read lands. */
export function NessieSkeleton(props: { variant?: NessieSkeletonVariant; count?: number }) {
  const { variant = 'list', count = 6 } = props
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const reduceMotion = useReduceMotion()
  const pulse = useRef(new Animated.Value(1)).current
  useEffect(() => {
    if (reduceMotion) return undefined
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: opacity.skeleton, duration: motion.slow * 3, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: motion.slow * 3, useNativeDriver: true }),
      ]),
    )
    loop.start()
    return () => loop.stop()
  }, [pulse, reduceMotion])
  const bar = (width: number | undefined, height: number = space.s12) => (
    <View
      style={{
        width,
        height,
        alignSelf: width === undefined ? 'stretch' : 'flex-start',
        borderRadius: radius.xs,
        backgroundColor: palette.surfacePressed,
      }}
    />
  )
  return (
    <Animated.View
      accessible
      accessibilityLabel={strings.loading}
      style={{ paddingHorizontal: space.s16, opacity: pulse }}
    >
      {Array.from({ length: count }, (_, index) =>
        variant === 'list' ? (
          <View
            key={index}
            style={{ height: size.skeletonRow, flexDirection: 'row', alignItems: 'center', gap: space.s12 }}
          >
            <View
              style={{
                width: size.avatarMd,
                height: size.avatarMd,
                borderRadius: radius.full,
                backgroundColor: palette.surfacePressed,
              }}
            />
            <View style={{ flex: 1, gap: space.s8 }}>
              {bar(index % 2 === 0 ? 160 : 120)}
              {bar(undefined, space.s8)}
            </View>
          </View>
        ) : variant === 'detail' ? (
          <View key={index} style={{ paddingVertical: space.s8, gap: space.s8 }}>
            {bar(index === 0 ? 200 : 96, index === 0 ? space.s20 : space.s8)}
            {bar(undefined)}
          </View>
        ) : (
          <View
            key={index}
            style={{
              height: size.avatarXxl,
              marginVertical: space.s4,
              borderRadius: radius.lg,
              backgroundColor: palette.surfacePressed,
            }}
          />
        ),
      )}
    </Animated.View>
  )
}

/** Where a read stands. */
export type NessieLoadPhase<Value> =
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | { status: 'loaded'; value: Value }

/**
 * Shows a read as it stands: the skeleton, the failure with its retry, or the content. Content
 * decides what “nothing here” looks like, so a read that is still on its way is never shown as empty.
 */
export function NessieLoadState<Value>(props: {
  phase: NessieLoadPhase<Value>
  skeleton?: NessieSkeletonVariant
  onRetry?: () => void
  children: (value: Value) => ReactNode
}) {
  const { phase } = props
  if (phase.status === 'loading') return <NessieSkeleton variant={props.skeleton} />
  if (phase.status === 'failed') return <NessieErrorState message={phase.message} onRetry={props.onRetry} />
  return <>{props.children(phase.value)}</>
}

/** Where a list that loads in pages stands. `finished`: everything is loaded and the footer disappears. */
export type NessiePagingState = { status: 'more' | 'loading' | 'finished' } | { status: 'failed'; message: string }

/**
 * The last row of a list that loads in pages. A person asks for the next page; nothing loads by
 * scrolling. `title` replaces “Load more” where the list has its own word: “Earlier messages”.
 */
export function NessieLoadMore(props: { state: NessiePagingState; title?: string; onPress: () => void }) {
  const strings = useNessieStrings()
  const { state } = props
  if (state.status === 'finished') return null
  if (state.status === 'loading') return <NessieSpinner />
  if (state.status === 'failed') {
    return <NessieErrorState message={state.message} layout="inline" onRetry={props.onPress} />
  }
  return (
    <View style={{ alignItems: 'center' }}>
      <NessieButton title={props.title ?? strings.loadMore} variant="plain" onPress={props.onPress} />
    </View>
  )
}

/**
 * Previous and Next for a list read one page at a time, with “Page 2 of 7” when the count is known.
 * It is not shown when everything fits on one page. `page` starts at 1.
 */
export function NessiePager(props: {
  page: number
  pageCount?: number
  hasNext: boolean
  onPrevious: () => void
  onNext: () => void
}) {
  const strings = useNessieStrings()
  if (props.page <= 1 && !props.hasNext) return null
  return (
    <View style={{ paddingHorizontal: space.s4, flexDirection: 'row', alignItems: 'center', gap: space.s8 }}>
      <NessieIconButton
        icon="chevronLeft"
        label={strings.previous}
        disabled={props.page <= 1}
        onPress={props.onPrevious}
      />
      <View style={{ flex: 1, alignItems: 'center' }}>
        {props.pageCount !== undefined ? (
          <NessieText variant="label" color="inkMuted" style={{ fontVariant: ['tabular-nums'] }}>
            {formatPage(strings, props.page, props.pageCount)}
          </NessieText>
        ) : null}
      </View>
      <NessieIconButton icon="chevronRight" label={strings.next} disabled={!props.hasNext} onPress={props.onNext} />
    </View>
  )
}

export type NessieSaveState = 'idle' | 'saving' | 'saved' | 'failed'

/** The one line that says a form saved itself. Forms save as they change; this replaces a Save button. */
export function NessieSaveStatus(props: { state: NessieSaveState; onRetry?: () => void }) {
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const { state } = props
  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      style={{ minHeight: size.iconLg, flexDirection: 'row', alignItems: 'center', gap: space.s6 }}
    >
      {state === 'saving' ? <ActivityIndicator size="small" color={palette.inkSubtle} /> : null}
      {state === 'saved' ? <NessieIcon name="check" size="sm" color="success" /> : null}
      {state === 'failed' ? <NessieIcon name="error" size="sm" color="danger" /> : null}
      {state === 'idle' ? null : (
        <NessieText variant="caption" color={state === 'failed' ? 'dangerText' : 'inkMuted'}>
          {state === 'saving' ? strings.saving : state === 'saved' ? strings.saved : strings.saveFailed}
        </NessieText>
      )}
      {state === 'failed' && props.onRetry ? <NessieLink title={strings.retry} onPress={props.onRetry} /> : null}
    </View>
  )
}

/** A passing confirmation, with at most one action to take it back. `duration` is in seconds. */
export type NessieToast = {
  id?: string
  message: string
  actionTitle?: string
  onAction?: () => void
  duration?: number
}

/**
 * Shows a toast above the bottom edge of the screen it is the last child of, while it is given one.
 * It asks to be dismissed when its time is up or its action is pressed.
 */
export function NessieToastHost(props: { toast: NessieToast | null; onDismiss: () => void }) {
  const { toast, onDismiss } = props
  const palette = useNessiePalette()
  const dismiss = useRef(onDismiss)
  useEffect(() => {
    dismiss.current = onDismiss
  })
  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => dismiss.current(), (toast.duration ?? 5) * 1000)
    return () => clearTimeout(timer)
  }, [toast])
  if (!toast) return null
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: space.s16 }}>
      <View
        accessibilityLiveRegion="polite"
        style={[
          {
            minHeight: size.controlRegular,
            paddingHorizontal: space.s16,
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.s12,
            borderRadius: radius.lg,
            backgroundColor: palette.ink,
          },
          elevationStyle('floating'),
        ]}
      >
        <NessieText variant="label" tint={palette.surface} style={{ flex: 1 }}>
          {toast.message}
        </NessieText>
        {toast.actionTitle ? (
          <NessiePressable
            feedback="fade"
            onPress={() => {
              toast.onAction?.()
              onDismiss()
            }}
            style={{ minHeight: size.touchTarget, justifyContent: 'center' }}
          >
            <NessieText variant="labelStrong" tint={palette.surface}>
              {toast.actionTitle}
            </NessieText>
          </NessiePressable>
        ) : null}
      </View>
    </View>
  )
}
